// @ts-nocheck
import { createId, type DrawingHost, type GuessRoute, type MusePicture, type Picture, type RoomDrawing } from "./contract";
import { describeReport, type ReportedCall } from "./call-report";
import { KOREAN, type LanguagePack } from "./language-pack";
import { MuseCall } from "./muse-call";
import { TEST_PICTURES, type TestPicture } from "./test-pictures";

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
  pack?(): LanguagePack;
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
  private pack: LanguagePack = KOREAN;

  constructor(
    private readonly port: RoomDrawing,
    private readonly host: ConnectionTestHost,
  ) {}

  async start(): Promise<void> {
    if (this.running) return;
    this.pack = this.host.pack?.() ?? KOREAN;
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
    const { calls, pack: { texts } } = this;
    const { test } = texts;
    const guesses = (route: GuessRoute) => calls.filter((call) => call.kind === "guess" && call.route === route);
    return describeReport(
      test.heading(calls.length, TEST_PLAN.total, this.stopped),
      [
        ...ROUTES.map((route) => ({ name: test.byRoute(test.guess, test.routes[route]), calls: guesses(route) })),
        ...ROUTES.map((route) => ({
          name: test.byRoute(texts.musePicture, test.routes[route]), calls: calls.filter((call) => call.kind === "pictures" && call.route === route),
        })),
      ],
      texts,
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
    const { language, texts, answers, testWords } = this.pack;
    const { now, sleep, random, usage } = this.host;
    const host: DrawingHost = { now: () => now.call(this.host), sleep: (ms) => sleep.call(this.host, ms), random: () => random.call(this.host), usage: () => usage.call(this.host), texts };
    const spoken = language === "ko" ? {} : { language };
    const guesses = ROUTES.flatMap((route) =>
      TEST_PICTURES.map((picture, index) => ({
        title: texts.test.picture(index + 1),
        begin: (changed: () => void) => {
          const { mime, data, preview } = this.host.paint(picture);
          const taskId = createId("task");
          const roundId = createId("test");
          const ask = () => this.port.askGuess({ ...spoken, taskId, roundId, sequence: 1, route, mime, picture: data, initials: answers.hintOf(testWords[index]!), ...(preview && { preview }) });
          return new MuseCall(this.port, host, { taskId, kind: "guess", sequence: 1, route, singleAttempt: true, limitMs: GUESS_LIMIT_MS }, ask, changed);
        },
        judge: (call: MuseCall) => answers.isSame(testWords[index]!, call.task?.guess ?? ""),
      })),
    );
    const pictures = ROUTES.flatMap((route) => PICTURE_COUNTS.map((count) => ({
      title: texts.test.musePictures(count),
      begin: (changed: () => void) => {
        const taskId = createId("task");
        const roundId = createId("test");
        return new MuseCall(this.port, host, { taskId, kind: "pictures", sequence: 1, route, singleAttempt: true, limitMs: PICTURES_LIMIT_MS }, () => this.port.askPictures({ ...spoken, taskId, roundId, count, route }), changed);
      },
      judge: () => null,
    })));
    return [...guesses, ...pictures];
  }
}
