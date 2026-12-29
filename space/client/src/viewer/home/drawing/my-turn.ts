// @ts-nocheck
import {
  CHOOSE_SECONDS,
  createId,
  DRAW_SECONDS,
  ERASE_SECONDS,
  FIRST_SEND_SECONDS,
  MOST_SENDS,
  type DrawingHost,
  type GuessRoute,
  type Outcome,
  type Picture,
  type RoomDrawing,
  type TurnGuess,
} from "./contract";
import { KOREAN, type LanguagePack } from "./language-pack";
import { MuseCall } from "./muse-call";
import type { OfferedWord } from "./my-words";
import { TurnClock } from "./turn-clock";

export type MyPhase = "choose" | "draw" | "wait" | "writing" | "done";

export type MyTurnEvent =
  | { kind: "began" }
  | { kind: "sent"; early: boolean }
  | { kind: "ten-left" }
  | { kind: "guessed"; guess: string; line: string | null; near: boolean }
  | { kind: "writing" }
  | { kind: "done" };

export interface MyTurnHost extends DrawingHost {
  language?: LanguagePack;
  hasInk(): boolean;
  takePicture(): Picture;
  onEvent(event: MyTurnEvent): void;
  onChange(): void;
}

export class MyTurn {
  readonly drawer = "user";
  readonly calls: MuseCall[] = [];
  readonly guesses: TurnGuess[] = [];
  phase: MyPhase = "choose";
  outcome: Outcome | null = null;
  hitLine: string | null = null;
  lastPicture: Picture | null = null;
  word: OfferedWord | null = null;
  private readonly clock: TurnClock;
  private chooseBy: number | null;
  private eraseBy = 0;
  private sendWhenAnswered = false;
  private writingDenied = false;
  private saidTenLeft = false;
  private readonly language: LanguagePack;

  constructor(
    private readonly port: RoomDrawing,
    private readonly host: MyTurnHost,
    readonly roundId: string,
    readonly options: readonly OfferedWord[],
    held = false,
  ) {
    this.clock = new TurnClock(DRAW_SECONDS * 1000, host.now);
    this.language = host.language ?? KOREAN;
    this.chooseBy = held ? null : host.now() + CHOOSE_SECONDS * 1000;
  }

  get leftMs(): number {
    return this.clock.leftMs;
  }

  get chooseLeftMs(): number {
    return this.chooseBy === null ? CHOOSE_SECONDS * 1000 : Math.max(0, this.chooseBy - this.host.now());
  }

  get eraseLeftMs(): number {
    return Math.max(0, this.eraseBy - this.host.now());
  }

  get clockRuns(): boolean {
    return this.clock.running;
  }

  get canDraw(): boolean {
    return this.phase === "draw" || (this.phase === "writing" && this.calls.length < MOST_SENDS);
  }

  get sendsLeft(): number {
    return MOST_SENDS - this.calls.length;
  }

  get pending(): MuseCall | null {
    const last = this.calls.at(-1);
    return last && (last.state === "waiting" || last.state === "failed") ? last : null;
  }

  release(): void {
    this.chooseBy ??= this.host.now() + CHOOSE_SECONDS * 1000;
  }

  choose(word: OfferedWord): void {
    if (this.phase !== "choose" || this.chooseBy === null) return;
    this.word = word;
    this.phase = "draw";
    this.clock.run();
    this.host.onEvent({ kind: "began" });
    this.host.onChange();
  }

  finishDrawing(): void {
    if (this.phase !== "draw" || !this.host.hasInk()) return;
    this.clock.pause();
    this.phase = "wait";
    if (this.pending) this.sendWhenAnswered = this.sendsLeft > 0;
    else this.send(true);
    this.host.onChange();
  }

  askAgain(): void {
    this.pending?.again();
  }

  skip(): void {
    if (this.pending?.stuck) this.end("void");
  }

  endErasing(): void {
    if (this.phase !== "writing") return;
    if (this.sendsLeft === 0) return this.end("miss");
    this.carryOn();
  }

  denyWriting(): void {
    if (this.phase !== "writing") return;
    this.writingDenied = true;
    const guess = this.guesses.at(-1)!;
    if (this.judge(guess.text)) {
      guess.correct = true;
      return this.end("hit");
    }
    guess.near = this.language.answers.isNear(this.word!, guess.text);
    if (this.sendsLeft === 0) return this.end("miss");
    this.carryOn();
  }

  tick(): void {
    if (this.phase === "choose" && this.chooseLeftMs === 0) {
      return this.choose(this.options[Math.floor(this.host.random() * this.options.length)]!);
    }
    if (this.phase === "writing" && this.eraseLeftMs === 0) return this.endErasing();
    if (this.phase !== "draw") return;
    if (!this.saidTenLeft && this.clock.leftMs <= 10_000 && this.clock.leftMs > 0) {
      this.saidTenLeft = true;
      this.host.onEvent({ kind: "ten-left" });
    }
    if (this.clock.leftMs === 0) return this.timeUp();
    if (this.calls.length === 0 && this.clock.elapsedMs >= FIRST_SEND_SECONDS * 1000 && this.host.hasInk()) {
      this.send(false);
      this.host.onChange();
    }
  }

  leave(): void {
    if (this.phase === "done") return;
    this.phase = "done";
    this.clock.pause();
    this.pending?.stop();
  }

  private timeUp(): void {
    this.clock.pause();
    if (this.pending) {
      this.phase = "wait";
      this.sendWhenAnswered = this.sendsLeft > 0;
    } else if (this.sendsLeft > 0 && this.host.hasInk()) {
      this.phase = "wait";
      this.send(true);
    } else return this.end("miss");
    this.host.onChange();
  }

  private send(early: boolean): void {
    this.sendWhenAnswered = false;
    const taskId = createId("task");
    const sequence = this.calls.length + 1;
    const { mime, data, preview } = this.host.takePicture();
    this.lastPicture = { mime, data };
    const last = this.guesses.at(-1);
    const nearGuess = last?.near ? { nearGuess: last.text } : {};
    const { hint } = this.word!;
    const { language, answers } = this.language;
    const initials = answers.hintOf(this.word!);
    const ask = (route: GuessRoute, attempt: number) => this.port.askGuess({
      ...(language !== "ko" && { language }), taskId, roundId: this.roundId, sequence, route, attempt, hint, initials, ...nearGuess, mime, picture: data, ...(preview && { preview }),
    });
    this.calls.push(new MuseCall(this.port, this.host, { taskId, kind: "guess", sequence, route: "inference" }, ask, (call) => this.heard(call)));
    this.host.onEvent({ kind: "sent", early });
  }

  private judge(guess: string): boolean {
    return this.language.answers.isSame(this.word!, guess);
  }

  private heard(call: MuseCall): void {
    if (this.phase === "done" || call !== this.calls.at(-1)) return;
    const { task } = call;
    if (call.state !== "answered" || !task) return this.host.onChange();
    const text = task.guess ?? "";
    const sawWriting = task.sawWriting && !this.writingDenied;
    const correct = !sawWriting && this.judge(text);
    const near = !sawWriting && this.language.answers.isNear(this.word!, text);
    this.guesses.push({ text, correct, near, accepted: false, at: Math.round(this.clock.elapsedMs) });
    this.hitLine = task.hitLine;
    if (correct) return this.end("hit");
    if (sawWriting) {
      this.clock.pause();
      this.phase = "writing";
      this.eraseBy = this.host.now() + ERASE_SECONDS * 1000;
      this.host.onEvent({ kind: "writing" });
      return this.host.onChange();
    }
    if (this.sendsLeft === 0) return this.end("miss");
    this.host.onEvent({ kind: "guessed", guess: text, line: task.line, near });
    if (this.phase === "wait") this.carryOn();
    this.host.onChange();
  }

  private carryOn(): void {
    if (this.sendWhenAnswered || this.clock.leftMs === 0) {
      if (!this.host.hasInk()) return this.end("miss");
      this.phase = "wait";
      this.send(true);
    } else {
      this.phase = "draw";
      this.clock.run();
    }
    this.host.onChange();
  }

  private end(outcome: Outcome): void {
    this.clock.pause();
    this.phase = "done";
    this.outcome = outcome;
    this.pending?.stop();
    if (this.host.hasInk()) this.lastPicture = this.host.takePicture();
    this.host.onEvent({ kind: "done" });
    this.host.onChange();
  }
}
