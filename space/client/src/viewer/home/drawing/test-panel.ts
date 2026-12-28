// @ts-nocheck
import { createElement } from "../../desktop/dom";
import { describeReport, type ReportedCall } from "./call-report";
import { ConnectionTest, TEST_PLAN } from "./connection-test";
import type { DrawingHost, DrawingRound, MusePicture, RoomDrawing } from "./contract";
import { finishMusePicture } from "./muse-paint";
import { paintStrokePicture, pictureOf } from "./paint";
import { TEST_PICTURES } from "./test-pictures";

const ROUNDS_REPORTED = 10;
const THUMB_SIDE = 200;

const button = (textContent: string, onPress: () => void, className = "secondary"): HTMLButtonElement => {
  const element = createElement("button", { type: "button", className, textContent });
  element.addEventListener("click", onPress);
  return element;
};

export function reportedCalls(rounds: readonly DrawingRound[]): ReportedCall[] {
  return rounds.slice(0, ROUNDS_REPORTED).flatMap((round) =>
    round.calls.map((call) => {
      const guess = call.kind === "guess" ? round.guesses[call.sequence - 1] : undefined;
      return {
        ...call,
        title: round.drawer === "user" ? `내 그림 ${call.sequence}번째 보내기` : "뮤즈 그림",
        matches: guess && call.status === "answered" ? guess.correct || guess.accepted : null,
      };
    }),
  );
}

export class TestPanel {
  readonly element = createElement("div", { className: "drawing-test" });
  private readonly note = createElement("p", { className: "drawing-note" });
  private readonly copied = createElement("span", { className: "drawing-note" });
  private readonly text = createElement("textarea", { readOnly: true, rows: 9, ariaLabel: "연결 시험 결과" });
  private readonly drawn = createElement("div", { className: "drawing-thumbs" });
  private readonly startButton = button("시험 시작", () => void this.test.start(), "drawing-main-button");
  private readonly stopButton = button("멈추기", () => this.test.stop());
  private readonly copyButton = button("결과 복사", () => void this.copy());
  private readonly test: ConnectionTest;
  private rounds: readonly DrawingRound[] = [];
  private readonly thumbnails = new WeakMap<MusePicture, HTMLElement>();

  constructor(port: RoomDrawing, host: DrawingHost, onBack: () => void) {
    this.test = new ConnectionTest(port, {
      now: () => host.now(),
      sleep: (ms) => host.sleep(ms),
      random: () => host.random(),
      usage: () => host.usage(),
      paint: ({ strokes }) => pictureOf((canvas) => paintStrokePicture(canvas, strokes)),
      onChange: () => this.render(),
    });
    const controls = createElement("div", { className: "drawing-row" });
    controls.append(this.startButton, this.stopButton, this.copyButton, button("돌아가기", onBack), this.copied);
    this.note.setAttribute("role", "status");
    this.copied.setAttribute("role", "status");
    this.element.append(
      createElement("h3", { textContent: "연결 시험" }),
      createElement("p", {
        textContent: `뮤즈를 모두 ${TEST_PLAN.total}번 부릅니다. ${TEST_PLAN.wakes}번은 깨워서 부탁하고, ${TEST_PLAN.direct}번은 그림을 바로 보여 줍니다. 깨워서 맞히는 ${TEST_PICTURES.length}번은 뮤즈가 그림을 여는 데 한 번씩 더 씁니다. 사용량이 줄어드니 필요할 때만 시작해 주세요.`,
      }),
      createElement("p", { className: "drawing-note", textContent: `정해 둔 선 그림 ${TEST_PICTURES.length}장을 두 가지 방법으로 맞히게 하고, 뮤즈에게 그림을 한 장, 두 장, 석 장씩 맡깁니다. 하나씩 차례로 해서 몇 분 넘게 걸릴 수 있습니다.` }),
      controls,
      this.note,
      this.drawn,
      this.text,
    );
    this.render();
  }

  get running(): boolean {
    return this.test.running;
  }

  open(rounds: readonly DrawingRound[]): void {
    this.rounds = rounds;
    this.copied.textContent = "";
    this.render();
  }

  stop(): void {
    this.test.stop();
  }

  private render(): void {
    const { test } = this;
    this.startButton.hidden = test.running;
    this.startButton.textContent = test.finished ? "다시 시험" : "시험 시작";
    this.stopButton.hidden = !test.running;
    this.note.textContent = test.running ? (test.stopped ? "멈추는 중입니다." : `시험 중 ${test.now}`) : test.finished ? (test.stopped ? "멈췄습니다. 여기까지의 결과입니다." : "시험을 마쳤습니다.") : "";
    const played = reportedCalls(this.rounds);
    const texts = [
      ...(test.calls.length ? [test.report()] : []),
      ...(played.length
        ? [describeReport("게임 중에 잰 시간(최근 차례부터)", [
            { name: "추측", calls: played.filter(({ kind }) => kind === "guess") },
            { name: "뮤즈 그림", calls: played.filter(({ kind }) => kind === "pictures") },
          ])]
        : []),
    ];
    this.text.value = texts.join("\n\n");
    this.text.hidden = this.copyButton.hidden = texts.length === 0;
    this.drawn.replaceChildren(
      ...test.drawn.map((picture) => {
        const known = this.thumbnails.get(picture);
        if (known) return known;
        const { strokes, word } = picture;
        const figure = createElement("figure");
        const canvas = createElement("canvas", { width: THUMB_SIDE, height: THUMB_SIDE });
        void finishMusePicture(canvas, strokes);
        figure.append(canvas, createElement("figcaption", { textContent: word ?? "" }));
        this.thumbnails.set(picture, figure);
        return figure;
      }),
    );
  }

  private async copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.text.value);
      this.copied.textContent = "복사했습니다.";
    } catch {
      this.text.focus();
      this.text.select();
      this.copied.textContent = "선택한 글을 복사해 주세요.";
    }
  }
}
