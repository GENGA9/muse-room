// @ts-nocheck
import {
  DRAW_SECONDS,
  HINT_RETRY_MS,
  LETTER_SECONDS,
  revealSeconds,
  type DrawingHost,
  type HintStep,
  type MusePicture,
  type Outcome,
  type RoomDrawing,
  type TurnGuess,
  type Verdict,
} from "./contract";
import type { MuseCall } from "./muse-call";
import type { WordHint } from "./my-words";
import { KOREAN_TEXTS } from "./texts";
import { TurnClock } from "./turn-clock";

export type MusePhase = "prepare" | "draw" | "judge" | "done";

export type MuseTurnEvent =
  | { kind: "waiting" }
  | { kind: "ready" }
  | { kind: "began" }
  | { kind: "wrong"; text: string; near: boolean }
  | { kind: "done" };

export interface MuseTurnHost extends DrawingHost {
  preparePicture?(picture: MusePicture): Promise<void>;
  onEvent(event: MuseTurnEvent): void;
  onChange(): void;
}

export class MuseTurn {
  readonly drawer = "muse";
  readonly guesses: TurnGuess[] = [];
  phase: MusePhase = "prepare";
  outcome: Outcome | null = null;
  notice: string | null = null;
  letters: string | null = null;
  initials: string | null = null;
  private lettersStep: HintStep | null = null;
  private askedStep: HintStep | null = null;
  private askLettersAt = 0;
  private readonly clock: TurnClock;
  private checking = 0;
  private preparing = false;
  private ready = false;
  private lastTriedMs = 0;

  constructor(
    private readonly port: RoomDrawing,
    private readonly host: MuseTurnHost,
    readonly roundId: string,
    readonly call: MuseCall,
    private held = false,
  ) {
    this.clock = new TurnClock(DRAW_SECONDS * 1000, host.now);
  }

  get calls(): readonly MuseCall[] {
    return [this.call];
  }

  get picture(): MusePicture | null {
    return this.call.task?.pictures[0] ?? null;
  }

  get leftMs(): number {
    return this.clock.leftMs;
  }

  get clockRuns(): boolean {
    return this.clock.running;
  }

  get revealMs(): number {
    return revealSeconds(this.picture?.strokes.length ?? 0) * 1000;
  }

  get shown(): number {
    if (this.phase === "prepare") return 0;
    return this.phase === "done" ? 1 : Math.min(1, this.clock.elapsedMs / this.revealMs);
  }

  get wordHint(): WordHint | null {
    return this.phase === "prepare" ? null : (this.picture?.hint ?? null);
  }

  get elapsedMs(): number {
    return this.clock.elapsedMs;
  }

  get quietMs(): number {
    return this.clock.elapsedMs - this.lastTriedMs;
  }

  start(): void {
    if (this.call.state === "answered") return this.begin();
    if (!this.held) this.host.onEvent({ kind: "waiting" });
    this.host.onChange();
  }

  release(): void {
    if (!this.held) return;
    this.held = false;
    if (this.phase !== "prepare") return;
    if (this.ready) this.reveal();
    else if (this.call.state !== "answered") this.host.onEvent({ kind: "waiting" });
  }

  callChanged(): void {
    if (this.phase === "prepare" && this.call.state === "answered") this.begin();
    else this.host.onChange();
  }

  askAgain(): void {
    this.call.again();
  }

  skip(): void {
    if (this.phase === "prepare" && this.call.stuck) this.end("void");
  }

  async guess(text: string): Promise<void> {
    const given = text.trim();
    if (this.phase !== "draw" || this.clock.leftMs === 0 || !given) return;
    const at = Math.round(this.clock.elapsedMs);
    this.lastTriedMs = at;
    this.notice = null;
    this.checking += 1;
    let verdict: Verdict | null = null;
    try {
      verdict = await this.port.answer(this.call.facts.taskId, given);
    } catch {
      this.notice = (this.host.texts ?? KOREAN_TEXTS).notChecked(given);
    } finally {
      this.checking -= 1;
    }
    if (this.isOver) return;
    if (verdict) this.guesses.push({ text: given, ...verdict, accepted: false, at });
    if (verdict?.correct) return this.end("hit");
    if (this.clock.leftMs === 0 && this.checking === 0) return this.end("miss");
    if (verdict) this.host.onEvent({ kind: "wrong", text: given, near: verdict.near });
    this.host.onChange();
  }

  tick(): void {
    if (this.phase !== "draw") return;
    if (this.clock.leftMs > 0) return this.seekLetters();
    this.clock.pause();
    if (this.checking === 0) return this.end("miss");
    this.phase = "judge";
    this.host.onChange();
  }

  leave(): void {
    if (this.isOver) return;
    this.phase = "done";
    this.clock.pause();
    this.call.stop();
  }

  private get dueStep(): HintStep | null {
    const { leftMs } = this.clock;
    if (leftMs <= LETTER_SECONDS * 1000) return "letter";
    return this.initials === null ? "initials" : null;
  }

  private seekLetters(): void {
    const step = this.dueStep;
    if (step === null || step === this.askedStep || step === this.lettersStep || this.host.now() < this.askLettersAt) return;
    this.askedStep = step;
    this.port.letters(this.call.facts.taskId, step).then(
      (letters) => {
        if (this.isOver || this.lettersStep === "letter") return;
        if (!letters.trim()) return this.retryLetters(step);
        if (step === "initials") this.initials = letters;
        this.letters = letters;
        this.lettersStep = step;
        this.host.onChange();
      },
      () => this.retryLetters(step),
    );
  }

  private retryLetters(step: HintStep): void {
    if (this.askedStep !== step || this.isOver) return;
    this.askedStep = null;
    this.askLettersAt = this.host.now() + HINT_RETRY_MS;
  }

  private get isOver(): boolean {
    return this.phase === "done";
  }

  private begin(): void {
    if (this.preparing || this.ready) return;
    const picture = this.picture;
    const painting = picture ? this.host.preparePicture?.(picture) : undefined;
    if (!painting) return this.becomeReady();
    this.preparing = true;
    const becomeReady = () => this.becomeReady();
    void painting.then(becomeReady, becomeReady);
  }

  private becomeReady(): void {
    if (this.phase !== "prepare" || this.ready) return;
    this.ready = true;
    this.host.onEvent({ kind: "ready" });
    if (!this.held) this.reveal();
  }

  private reveal(): void {
    this.initials = this.picture?.initials ?? null;
    this.letters = this.initials;
    this.phase = "draw";
    this.clock.run();
    this.seekLetters();
    this.host.onEvent({ kind: "began" });
    this.host.onChange();
  }

  private end(outcome: Outcome): void {
    this.clock.pause();
    this.phase = "done";
    this.outcome = outcome;
    this.call.stop();
    this.host.onEvent({ kind: "done" });
    this.host.onChange();
  }
}
