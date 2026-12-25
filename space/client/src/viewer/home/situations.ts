// @ts-nocheck
import type { LineGroup } from "./line-book";
import { WELCOME_AWAY_MS } from "./presence";
import type { ActRequest } from "./reactions";

export interface SituationHost {
  greet(request: ActRequest, waitMs: number): void;
  welcome(): void;
}

const MINUTE_MS = 60_000;
const CURSOR_AWAY_MS = 90_000;
const GREETING_GAP_MS = 5 * MINUTE_MS;
const GREETING_WAIT_MS = 5000;
const CHEER_WAIT_MS = 3000;

export class Situations {
  private lastUserAt = Date.now();
  private lastGreetingAt = -Infinity;

  constructor(private readonly host: SituationHost) {}

  arrived(): void {
    this.lastUserAt = Date.now();
    this.welcome();
  }

  userStirred(dozed: boolean): void {
    const now = Date.now();
    const awayMs = now - this.lastUserAt;
    this.lastUserAt = now;
    if (awayMs >= WELCOME_AWAY_MS) this.welcome();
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

  private welcome(): void {
    this.lastGreetingAt = Date.now();
    this.host.welcome();
  }

  private greet(request: ActRequest & { line?: LineGroup }): void {
    this.lastGreetingAt = Date.now();
    this.host.greet(request, GREETING_WAIT_MS);
  }
}
