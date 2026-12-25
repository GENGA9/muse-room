// @ts-nocheck
import type { AppDataClient } from "./app-data";
import type { UsageState } from "./usage-week";

export const POLL_MS = 2 * 60_000;
export const WAITING_POLL_MS = 5000;

export interface FeedTimers {
  schedule(callback: () => void, delayMs: number): number;
  cancel(timer: number): void;
}

const browserTimers: FeedTimers = {
  schedule: (callback, delayMs) => window.setTimeout(callback, delayMs),
  cancel: (timer) => window.clearTimeout(timer),
};

export class UsageFeed {
  private state: UsageState | null = null;
  private clockOffset = 0;
  private timer: number | undefined;

  constructor(
    private readonly data: Pick<AppDataClient, "route">,
    private readonly listener: (state: UsageState) => void,
    private readonly timers: FeedTimers = browserTimers,
    private readonly localNow: () => number = Date.now,
  ) {}

  now(): number {
    return this.localNow() + this.clockOffset;
  }

  load(): Promise<void> {
    return this.receive(["state"], "GET");
  }

  refresh(): Promise<void> {
    return this.receive(["refresh"], "POST");
  }

  private async receive(path: string[], method: "GET" | "POST"): Promise<void> {
    try {
      const state: UsageState = await (await this.data.route(path, { method })).json();
      this.state = state;
      this.clockOffset = state.now - this.localNow();
      this.listener(state);
    } catch (error) {
      console.warn("usage", error);
    } finally {
      this.plan();
    }
  }

  private plan(): void {
    if (this.timer !== undefined) this.timers.cancel(this.timer);
    const { state } = this;
    const waiting = state?.supported && (state.reading || (state.readAt === null && state.problem === null));
    this.timer = this.timers.schedule(() => void this.load(), waiting ? WAITING_POLL_MS : POLL_MS);
  }
}
