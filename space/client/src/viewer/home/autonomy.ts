// @ts-nocheck
export const AUTONOMY_LEVELS = ["off", "some", "often"] as const;
export type AutonomyLevel = (typeof AUTONOMY_LEVELS)[number];

export interface AutonomyHost {
  isFree(): boolean;
  canShow(clip: string): boolean;
  restClips(): string[];
  move(clip: string, times?: number): void;
}

const MEAN_MS: Readonly<Record<Exclude<AutonomyLevel, "off">, number>> = { some: 240_000, often: 90_000 };
const SPREAD = 0.55;
const RETRY_MS = 15_000;
const MOVES = ["stretch", "tea", "curtsy", "window"];
const REST_CHECK_MS = 1000;
const REST_PAUSE_MS = { shortest: 20_000, longest: 45_000 };
const MOST_REST_LAPS = 2;

export class Autonomy {
  private level: AutonomyLevel = "off";
  private last: string | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private restTimer: ReturnType<typeof setInterval> | undefined;
  private restedMs = 0;
  private restPauseMs: number | null = null;

  constructor(
    private readonly host: AutonomyHost,
    private readonly random: () => number = Math.random,
  ) {}

  setLevel(level: AutonomyLevel): void {
    if (level === this.level) return;
    this.level = level;
    this.plan();
    this.watchRest();
  }

  private watchRest(): void {
    clearInterval(this.restTimer);
    this.restedMs = 0;
    if (this.level !== "off") this.restTimer = setInterval(() => this.rest(), REST_CHECK_MS);
  }

  private rest(): void {
    const clips = this.host.restClips();
    if (clips.length === 0 || !this.host.isFree()) {
      this.restedMs = 0;
      return;
    }
    this.restPauseMs ??= REST_PAUSE_MS.shortest + this.random() * (REST_PAUSE_MS.longest - REST_PAUSE_MS.shortest);
    this.restedMs += REST_CHECK_MS;
    if (this.restedMs < this.restPauseMs) return;
    this.restedMs = 0;
    this.restPauseMs = null;
    this.host.move(clips[Math.floor(this.random() * clips.length)], 1 + Math.floor(this.random() * MOST_REST_LAPS));
  }

  private plan(): void {
    clearTimeout(this.timer);
    if (this.level === "off") return;
    const mean = MEAN_MS[this.level];
    this.timer = setTimeout(() => this.act(), mean * (1 - SPREAD + this.random() * SPREAD * 2));
  }

  private act(): void {
    if (!this.host.isFree()) {
      this.timer = setTimeout(() => this.act(), RETRY_MS);
      return;
    }
    const moves = MOVES.filter((clip) => this.host.canShow(clip));
    const others = moves.filter((clip) => clip !== this.last);
    const choices = others.length > 0 ? others : moves;
    if (choices.length > 0) {
      this.last = choices[Math.floor(this.random() * choices.length)];
      this.host.move(this.last);
    }
    this.plan();
  }
}
