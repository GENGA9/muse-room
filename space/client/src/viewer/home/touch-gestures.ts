// @ts-nocheck
import type { TouchSpot } from "./touch-areas";

export interface PressPoint {
  x: number;
  y: number;
  spot: TouchSpot;
}

export interface GestureEvents {
  onTap(spot: TouchSpot): void;
  onHold(spot: TouchSpot): void;
  onRub(): void;
  onRubEnd(): void;
}

const HOLD_MS = 650;
const SLIP_PX = 12;
const RUB_TRAVEL_PX = 48;
const RUB_PAUSE_MS = 600;
const LONGEST_RUB_MS = 30_000;

type Timer = ReturnType<typeof setTimeout> | undefined;

export class TouchGestures {
  private start: PressPoint | null = null;
  private lastX = 0;
  private travel = 0;
  private slipped = false;
  private held = false;
  private rubbing = false;
  private rubbed = false;
  private holdTimer: Timer;
  private pauseTimer: Timer;
  private rubLimit: Timer;

  constructor(private readonly events: GestureEvents) {}

  press(point: PressPoint): void {
    this.cancel();
    this.start = point;
    this.lastX = point.x;
    this.travel = 0;
    this.slipped = false;
    this.held = false;
    this.rubbed = false;
    this.holdTimer = setTimeout(() => {
      this.held = true;
      this.events.onHold(point.spot);
    }, HOLD_MS);
  }

  move({ x, y, spot }: PressPoint): void {
    if (!this.start) return;
    const moved = Math.abs(x - this.lastX);
    this.lastX = x;
    if (Math.hypot(x - this.start.x, y - this.start.y) > SLIP_PX) {
      this.slipped = true;
      clearTimeout(this.holdTimer);
    }
    if (this.start.spot !== "head" || this.held || moved === 0) return;
    if (spot !== "head" && spot !== "face") return;
    this.travel += moved;
    if (this.travel < RUB_TRAVEL_PX) return;
    clearTimeout(this.holdTimer);
    this.keepRubbing();
  }

  release(): void {
    const { start } = this;
    const isTap = start !== null && !this.slipped && !this.held && !this.rubbed;
    this.cancel();
    if (isTap) this.events.onTap(start.spot);
  }

  cancel(): void {
    clearTimeout(this.holdTimer);
    this.start = null;
    this.stopRubbing();
  }

  private keepRubbing(): void {
    clearTimeout(this.pauseTimer);
    this.pauseTimer = setTimeout(() => this.stopRubbing(), RUB_PAUSE_MS);
    if (this.rubbing) return;
    this.rubbing = true;
    this.rubbed = true;
    this.rubLimit = setTimeout(() => this.stopRubbing(), LONGEST_RUB_MS);
    this.events.onRub();
  }

  private stopRubbing(): void {
    clearTimeout(this.pauseTimer);
    clearTimeout(this.rubLimit);
    this.travel = 0;
    if (!this.rubbing) return;
    this.rubbing = false;
    this.events.onRubEnd();
  }
}
