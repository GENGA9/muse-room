// @ts-nocheck
import {
  CHOOSE_SECONDS,
  createId,
  DRAW_SECONDS,
  ERASE_SECONDS,
  FIRST_SEND_SECONDS,
  MOST_SENDS,
  type DrawingHost,
  type Outcome,
  type Picture,
  type RoomDrawing,
  type TurnGuess,
} from "./contract";
import { isNearAnswer, isSameAnswer } from "./judge";
import { MuseCall } from "./muse-call";
import type { MyWord } from "./my-words";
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
  word: MyWord | null = null;
  private readonly clock: TurnClock;
  private readonly chooseBy: number;
  private eraseBy = 0;
  private sendWhenAnswered = false;
  private writingDenied = false;
  private saidTenLeft = false;

  constructor(
    private readonly port: RoomDrawing,
    private readonly host: MyTurnHost,
    readonly roundId: string,
    readonly options: readonly MyWord[],
    private approvalsLeft: number,
  ) {
    this.clock = new TurnClock(DRAW_SECONDS * 1000, host.now);
    this.chooseBy = host.now() + CHOOSE_SECONDS * 1000;
  }

  get leftMs(): number {
    return this.clock.leftMs;
  }

  get chooseLeftMs(): number {
    return Math.max(0, this.chooseBy - this.host.now());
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

  get approvable(): number | null {
    const index = this.guesses.length - 1;
    const guess = this.guesses[index];
    if (!guess || guess.correct || guess.accepted || this.approvalsLeft <= 0) return null;
    if (this.phase === "writing" || this.outcome === "hit" || this.outcome === "void") return null;
    return index;
  }

  choose(word: MyWord): void {
    if (this.phase !== "choose") return;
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
    guess.near = isNearAnswer(this.word!, guess.text);
    if (this.sendsLeft === 0) return this.end("miss");
    this.carryOn();
  }

  approve(index: number): boolean {
    if (this.approvable !== index) return false;
    this.approvalsLeft -= 1;
    this.guesses[index]!.accepted = true;
    if (this.phase === "done") {
      this.outcome = "hit";
      this.host.onChange();
    } else this.end("hit");
    return true;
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
    const { mime, data } = this.host.takePicture();
    this.lastPicture = { mime, data };
    const last = this.guesses.at(-1);
    const nearGuess = last?.near ? { nearGuess: last.text } : {};
    const ask = () => this.port.askGuess({ taskId, roundId: this.roundId, sequence, hint: this.word!.hint, ...nearGuess, mime, picture: data });
    this.calls.push(new MuseCall(this.port, this.host, { taskId, kind: "guess", sequence }, ask, (call) => this.heard(call)));
    this.host.onEvent({ kind: "sent", early });
  }

  private judge(guess: string): boolean {
    return isSameAnswer(this.word!, guess);
  }

  private heard(call: MuseCall): void {
    if (this.phase === "done" || call !== this.calls.at(-1)) return;
    const { task } = call;
    if (call.state !== "answered" || !task) return this.host.onChange();
    const text = task.guess ?? "";
    const sawWriting = task.sawWriting && !this.writingDenied;
    const correct = !sawWriting && this.judge(text);
    const near = !sawWriting && isNearAnswer(this.word!, text);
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
