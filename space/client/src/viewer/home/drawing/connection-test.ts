// @ts-nocheck
import { createId, type DrawingHost, type GuessRoute, type MusePicture, type Picture, type RoomDrawing } from "./contract";
import { describeReport, ROUTE_NAMES, type ReportedCall } from "./call-report";
import { initialsOf } from "./initials";
import { isSameAnswer } from "./judge";
import { MuseCall } from "./muse-call";
import { TEST_PICTURES, type TestPicture } from "./test-pictures";
import { DRAWING_GAME_TITLE } from "./title";

const PICTURE_COUNTS = [1, 2, 3] as const;
const GUESS_LIMIT_MS = 180_000;
const PICTURES_LIMIT_MS = 300_000;
const CHECK_MS = 250;
const ROUTES: readonly GuessRoute[] = ["agent", "inference"];

export const TEST_PLAN = {
  wakes: TEST_PICTURES.length + PICTURE_COUNTS.length,
  direct: TEST_PICTURES.length + PICTURE_COUNTS.length,
  total: (TEST_PICTURES.length + PICTURE_COUNTS.length) * ROUTES.length,
} as const;

export interface ConnectionTestHost extends DrawingHost {
  paint(picture: TestPicture): Picture;
  onChange(): void;
}

interface Step {
  title: string;
  begin(changed: () => void): MuseCall;
  judge(call: MuseCall): boolean | null;
}

export class ConnectionTest {
  readonly calls: ReportedCall[] = [];
  readonly drawn: MusePicture[] = [];
  running = false;
  finished = false;
  stopped = false;
  now = "";
  private current: MuseCall | null = null;

  constructor(
    private readonly port: RoomDrawing,
    private readonly host: ConnectionTestHost,
  ) {}

  async start(): Promise<void> {
    if (this.running) return;
    this.calls.length = 0;
    this.drawn.length = 0;
    this.running = true;
    this.finished = this.stopped = false;
    const steps = this.steps();
    for (const [index, step] of steps.entries()) {
      if (this.stopped) break;
      this.now = `${index + 1}/${steps.length} ${step.title}`;
      this.host.onChange();
      await this.measure(step);
    }
    this.running = false;
    this.finished = true;
    this.current = null;
    this.host.onChange();
  }

  stop(): void {
    if (!this.running) return;
    this.stopped = true;
    this.current?.stop();
    this.host.onChange();
  }

  report(): string {
    const { calls } = this;
    const guesses = (route: GuessRoute) => calls.filter((call) => call.kind === "guess" && call.route === route);
    return describeReport(
      `${DRAWING_GAME_TITLE} 연결 시험 · ${calls.length}/${TEST_PLAN.total}건${this.stopped ? " · 중간에 멈춤" : ""}`,
      [
        ...ROUTES.map((route) => ({ name: `추측(${ROUTE_NAMES[route]})`, calls: guesses(route) })),
        ...ROUTES.map((route) => ({
          name: `뮤즈 그림(${ROUTE_NAMES[route]})`, calls: calls.filter((call) => call.kind === "pictures" && call.route === route),
        })),
      ],
    );
  }

  private async measure({ title, begin, judge }: Step): Promise<void> {
    let call: MuseCall;
    try {
      call = begin(() => {});
    } catch (error) {
      this.stopped = true;
      this.now = error instanceof Error ? error.message : String(error);
      return;
    }
    this.current = call;
    while (call.state === "waiting") {
      await this.host.sleep(CHECK_MS);
    }
    this.calls.push({ ...call.record(), title, matches: call.state === "answered" ? judge(call) : null });
    if (call.state === "failed") call.stop();
    if (call.facts.kind === "pictures" && call.state === "answered") this.drawn.push(...(call.task?.pictures ?? []));
    this.host.onChange();
  }

  private steps(): Step[] {
    const guesses = ROUTES.flatMap((route) =>
      TEST_PICTURES.map((picture, index) => ({
        title: `그림 ${index + 1}`,
        begin: (changed: () => void) => {
          const { mime, data, preview } = this.host.paint(picture);
          const taskId = createId("task");
          const roundId = createId("test");
          const ask = () => this.port.askGuess({ taskId, roundId, sequence: 1, route, mime, picture: data, initials: initialsOf(picture.word), ...(preview && { preview }) });
          return new MuseCall(this.port, this.host, { taskId, kind: "guess", sequence: 1, route, singleAttempt: true, limitMs: GUESS_LIMIT_MS }, ask, changed);
        },
        judge: (call: MuseCall) => isSameAnswer(picture, call.task?.guess ?? ""),
      })),
    );
    const pictures = ROUTES.flatMap((route) => PICTURE_COUNTS.map((count) => ({
      title: `뮤즈 그림 ${count}장`,
      begin: (changed: () => void) => {
        const taskId = createId("task");
        const roundId = createId("test");
        return new MuseCall(this.port, this.host, { taskId, kind: "pictures", sequence: 1, route, singleAttempt: true, limitMs: PICTURES_LIMIT_MS }, () => this.port.askPictures({ taskId, roundId, count, route }), changed);
      },
      judge: () => null,
    })));
    return [...guesses, ...pictures];
  }
}
