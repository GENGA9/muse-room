// @ts-nocheck
export class TurnClock {
  private spent = 0;
  private since: number | null = null;

  constructor(
    private readonly limitMs: number,
    private readonly now: () => number,
  ) {}

  get running(): boolean {
    return this.since !== null;
  }

  get elapsedMs(): number {
    return Math.min(this.limitMs, this.spent + (this.since === null ? 0 : this.now() - this.since));
  }

  get leftMs(): number {
    return this.limitMs - this.elapsedMs;
  }

  run(): void {
    if (this.since === null) this.since = this.now();
  }

  pause(): void {
    this.spent = this.elapsedMs;
    this.since = null;
  }
}
