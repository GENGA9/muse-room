// @ts-nocheck
import { DRAW_SECONDS, LETTER_HINT_SECONDS, REVEAL_SECONDS, type DrawingHost, type GuessRecord, type MusePicture, type Outcome, type RoomDrawing } from "./contract";
import type { MuseCall } from "./muse-call";
import { TurnClock } from "./turn-clock";

export type MusePhase = "prepare" | "draw" | "judge" | "done";

export type MuseTurnEvent =
  | { kind: "waiting" }
  | { kind: "began" }
  | { kind: "wrong"; text: string }
  | { kind: "done" };

export interface MuseTurnHost extends DrawingHost {
  onEvent(event: MuseTurnEvent): void;
  onChange(): void;
}

export class MuseTurn {
  readonly drawer = "muse";
  readonly guesses: GuessRecord[] = [];
  phase: MusePhase = "prepare";
  outcome: Outcome | null = null;
  notice: string | null = null;
  private readonly clock: TurnClock;
  private checking = 0;
  private lastTriedMs = 0;

  constructor(
    private readonly port: RoomDrawing,
    private readonly host: MuseTurnHost,
    readonly roundId: string,
    readonly call: MuseCall,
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

  get shown(): number {
    if (this.phase === "prepare") return 0;
    return this.phase === "done" ? 1 : Math.min(1, this.clock.elapsedMs / (REVEAL_SECONDS * 1000));
  }

  get letters(): number | null {
    return this.phase !== "prepare" && this.clock.leftMs <= LETTER_HINT_SECONDS * 1000 ? (this.picture?.letters ?? null) : null;
  }

  get quietMs(): number {
    return this.clock.elapsedMs - this.lastTriedMs;
  }

  start(): void {
    if (this.call.state === "answered") return this.begin();
    this.host.onEvent({ kind: "waiting" });
    this.host.onChange();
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
    let correct: boolean | null = null;
    try {
      correct = await this.port.answer(this.call.facts.taskId, given);
    } catch {
      this.notice = `‘${given}’을(를) 확인하지 못했어요. 다시 적어 주세요.`;
    } finally {
      this.checking -= 1;
    }
    if (this.isOver) return;
    if (correct !== null) this.guesses.push({ text: given, correct, accepted: false, at });
    if (correct) return this.end("hit");
    if (this.clock.leftMs === 0 && this.checking === 0) return this.end("miss");
    if (correct === false) this.host.onEvent({ kind: "wrong", text: given });
    this.host.onChange();
  }

  tick(): void {
    if (this.phase !== "draw" || this.clock.leftMs > 0) return;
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

  private get isOver(): boolean {
    return this.phase === "done";
  }

  private begin(): void {
    this.phase = "draw";
    this.clock.run();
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
