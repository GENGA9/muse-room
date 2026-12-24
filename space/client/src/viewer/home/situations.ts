import type { LineGroup } from "./line-book";
import type { ActRequest } from "./reactions";
import { isRecord } from "./storage";

export type DayBand = "morning" | "day" | "evening" | "night";

export interface GreetingMemory {
  band: string;
  at: number;
}

export interface SituationHost {
  greet(request: ActRequest, waitMs: number): void;
  recall(): unknown;
  remember(memory: GreetingMemory): void;
}

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
const DAY_STARTS_AT = 5;
const SKIP_GREETING_MS = 10 * MINUTE_MS;
const LONG_AWAY_MS = 30 * MINUTE_MS;
const CURSOR_AWAY_MS = 90_000;
const GREETING_GAP_MS = 5 * MINUTE_MS;
const GREETING_WAIT_MS = 5000;
const CHEER_WAIT_MS = 3000;

export function dayBand(hour: number): DayBand {
  if (hour >= DAY_STARTS_AT && hour < 11) return "morning";
  if (hour >= 11 && hour < 17) return "day";
  return hour >= 17 && hour < 22 ? "evening" : "night";
}

function bandKey(now: number): string {
  const band = dayBand(new Date(now).getHours());
  return `${new Date(now - DAY_STARTS_AT * HOUR_MS).toDateString()} ${band}`;
}

function parseMemory(stored: unknown): GreetingMemory | null {
  if (!isRecord(stored) || typeof stored.band !== "string" || typeof stored.at !== "number") return null;
  return { band: stored.band, at: stored.at };
}

export class Situations {
  private lastUserAt = Date.now();
  private lastGreetingAt = -Infinity;

  constructor(private readonly host: SituationHost) {}

  opened(): void {
    const now = Date.now();
    const before = parseMemory(this.host.recall());
    const band = bandKey(now);
    this.host.remember({ band, at: now });
    if (before?.band !== band) return this.greet({ clip: "wave", line: dayBand(new Date(now).getHours()) });
    if (now - before.at >= SKIP_GREETING_MS) this.greet({ clip: "smile", line: "again" });
  }

  userStirred(dozed: boolean): void {
    const now = Date.now();
    const awayMs = now - this.lastUserAt;
    this.lastUserAt = now;
    if (awayMs >= LONG_AWAY_MS) this.greet({ clip: "wave", line: "back" });
    else if (dozed) this.greet({ clip: "smile", line: "wake" });
  }

  cursorReturned(awayMs: number): void {
    if (awayMs >= CURSOR_AWAY_MS && Date.now() - this.lastGreetingAt >= GREETING_GAP_MS) this.greet({ clip: "wave" });
  }

  todoDone(): void {
    this.host.greet({ clip: "clap", line: "todo" }, CHEER_WAIT_MS);
  }

  chatOpened(): void {
    this.host.greet({ clip: "smile", line: "chat" }, 0);
  }

  private greet(request: ActRequest & { line?: LineGroup }): void {
    this.lastGreetingAt = Date.now();
    this.host.greet(request, GREETING_WAIT_MS);
  }
}
