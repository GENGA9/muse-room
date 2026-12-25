// @ts-nocheck
import type { GazeSide } from "./reactions";

export interface GazeEvents {
  onLook(side: GazeSide | null): void;
  onReturn(awayMs: number): void;
}

const SIDE_SHARE = 0.3;
const RETURN_SHARE = 0.36;
const DWELL_MS = 1500;
const LONGEST_LOOK_MS = 20_000;
const LEAST_GAP_MS = 8000;

export class GazeWatch {
  private side: GazeSide | null = null;
  private looking = false;
  private leftAt: number | null = null;
  private lookEndedAt = -Infinity;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly events: GazeEvents) {}

  moved(share: number): void {
    if (this.leftAt !== null) {
      this.events.onReturn(Date.now() - this.leftAt);
      this.leftAt = null;
    }
    const side = this.sideOf(share);
    if (side === this.side) return;
    this.settleOn(side);
  }

  left(): void {
    this.leftAt ??= Date.now();
    this.settleOn(null);
  }

  private sideOf(share: number): GazeSide | null {
    const limit = (side: GazeSide) => (side === this.side ? RETURN_SHARE : SIDE_SHARE);
    if (share < limit("left")) return "left";
    return share > 1 - limit("right") ? "right" : null;
  }

  private settleOn(side: GazeSide | null): void {
    clearTimeout(this.timer);
    this.side = side;
    this.lookAway();
    if (side) this.timer = setTimeout(() => this.look(side), Math.max(DWELL_MS, this.lookEndedAt + LEAST_GAP_MS - Date.now()));
  }

  private look(side: GazeSide): void {
    this.looking = true;
    this.events.onLook(side);
    this.timer = setTimeout(() => this.lookAway(), LONGEST_LOOK_MS);
  }

  private lookAway(): void {
    if (!this.looking) return;
    this.looking = false;
    this.lookEndedAt = Date.now();
    this.events.onLook(null);
  }
}
