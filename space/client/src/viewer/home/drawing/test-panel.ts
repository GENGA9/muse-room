// @ts-nocheck
import { createElement } from "../../desktop/dom";
import { describeReport, type ReportedCall } from "./call-report";
import { ConnectionTest, TEST_PLAN } from "./connection-test";
import type { DrawingHost, DrawingRound, MusePicture, RoomDrawing } from "./contract";
import { finishMusePicture } from "./muse-paint";
import { paintStrokePicture, pictureOf } from "./paint";
import { KOREAN, type LanguagePack } from "./language-pack";
import { TEST_PICTURES } from "./test-pictures";
import { KOREAN_TEXTS, type Texts } from "./texts";
import { Wording } from "./wording";
import { button } from "./dom-parts";

const ROUNDS_REPORTED = 10;
const THUMB_SIDE = 200;

export function reportedCalls(rounds: readonly DrawingRound[], texts: Texts = KOREAN_TEXTS): ReportedCall[] {
  return rounds.slice(0, ROUNDS_REPORTED).flatMap((round) =>
    round.calls.map((call) => {
      const guess = call.kind === "guess" ? round.guesses[call.sequence - 1] : undefined;
      return {
        ...call,
        title: round.drawer === "user" ? texts.test.mySend(call.sequence) : texts.musePicture,
        matches: guess && call.status === "answered" ? guess.correct || guess.accepted : null,
      };
    }),
  );
}

export class TestPanel {
  readonly element = createElement("div", { className: "drawing-test" });
  private readonly note = createElement("p", { className: "drawing-note" });
  private readonly copied = createElement("span", { className: "drawing-note" });
  private readonly text = createElement("textarea", { readOnly: true, rows: 9, });
  private readonly drawn = createElement("div", { className: "drawing-thumbs" });
  private readonly startButton = button("", "drawing-main-button", () => void this.test.start());
  private readonly stopButton = button("", "secondary", () => this.test.stop());
  private readonly copyButton = button("", "secondary", () => void this.copy());
  private readonly test: ConnectionTest;
  private rounds: readonly DrawingRound[] = [];
  private readonly thumbnails = new WeakMap<MusePicture, HTMLElement>();

  constructor(port: RoomDrawing, host: DrawingHost, onBack: () => void, private readonly wording = new Wording(), pack: () => LanguagePack = () => KOREAN) {
    this.test = new ConnectionTest(port, {
      now: () => host.now(),
      sleep: (ms) => host.sleep(ms),
      random: () => host.random(),
      usage: () => host.usage(),
      paint: ({ strokes }) => pictureOf((canvas) => paintStrokePicture(canvas, strokes), pack().texts.pictureTooBig),
      pack,
      onChange: () => this.render(),
    });
    const controls = createElement("div", { className: "drawing-row" });
    controls.append(this.startButton, this.stopButton, this.copyButton, wording.button(({ goBack }) => goBack, "secondary", onBack), this.copied);
    wording.text(this.stopButton, ({ test }) => test.stop);
    wording.text(this.copyButton, ({ test }) => test.copy);
    wording.name(this.text, ({ test }) => test.result);
    this.note.setAttribute("role", "status");
    this.copied.setAttribute("role", "status");
    this.element.append(
      wording.text(createElement("h3"), ({ connectionTest }) => connectionTest),
      wording.text(createElement("p"), ({ test }) => test.explain(TEST_PLAN.total, TEST_PLAN.wakes, TEST_PLAN.direct, TEST_PICTURES.length)),
      wording.text(createElement("p", { className: "drawing-note" }), ({ test }) => test.explainMore(TEST_PICTURES.length)),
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
    const { texts } = this.wording;
    this.startButton.hidden = test.running;
    this.startButton.textContent = test.finished ? texts.test.again : texts.test.start;
    this.stopButton.hidden = !test.running;
    this.note.textContent = test.running ? (test.stopped ? texts.test.stopping : texts.test.running(test.now)) : test.finished ? (test.stopped ? texts.test.stopped : texts.test.finished) : "";
    const played = reportedCalls(this.rounds, texts);
    const reports = [
      ...(test.calls.length ? [test.report()] : []),
      ...(played.length
        ? [describeReport(texts.test.played, [
            { name: texts.test.guess, calls: played.filter(({ kind }) => kind === "guess") },
            { name: texts.musePicture, calls: played.filter(({ kind }) => kind === "pictures") },
          ], texts)]
        : []),
    ];
    this.text.value = reports.join("\n\n");
    this.text.hidden = this.copyButton.hidden = reports.length === 0;
    this.drawn.replaceChildren(
      ...test.drawn.map((picture) => {
        const known = this.thumbnails.get(picture);
        if (known) return known;
        const { strokes } = picture;
        const figure = createElement("figure");
        const canvas = createElement("canvas", { width: THUMB_SIDE, height: THUMB_SIDE });
        void finishMusePicture(canvas, strokes);
        figure.append(canvas);
        this.thumbnails.set(picture, figure);
        return figure;
      }),
    );
  }

  private async copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.text.value);
      this.copied.textContent = this.wording.texts.test.copied;
    } catch {
      this.text.focus();
      this.text.select();
      this.copied.textContent = this.wording.texts.test.copyByHand;
    }
  }
}
