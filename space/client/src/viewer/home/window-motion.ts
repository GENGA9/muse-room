// @ts-nocheck
import { clamp } from "../math";

export type WindowMotionPhase = "closed" | "opening" | "open" | "closing";

export interface MotionPoint {
  x: number;
  y: number;
}

export interface MotionRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface MotionOffset {
  x: number;
  y: number;
  scale: number;
}

export interface WindowMotionSnapshot {
  phase: WindowMotionPhase;
  token: number;
  fromAnchor: boolean;
  wasVisible: boolean;
}

export interface MotionTimerHost {
  schedule(callback: () => void, delayMs: number): number;
  cancel(timerId: number): void;
}

export const MOTION_TIMING = {
  openMs: 270,
  closeMs: 180,
  reducedOpenMs: 120,
  reducedCloseMs: 90,
  fallbackBufferMs: 90,
} as const;

const ANCHOR_PULL = 0.55;
const MAX_OFFSET_X = 280;
const MAX_OFFSET_Y = 200;
const ANCHOR_SCALE = 0.84;
const CENTER_SCALE = 0.92;

export function computeMotionOffset(windowRect: MotionRect, anchor: MotionPoint | null): MotionOffset {
  if (!anchor) return { x: 0, y: 0, scale: CENTER_SCALE };
  const centerX = windowRect.left + windowRect.width / 2;
  const centerY = windowRect.top + windowRect.height / 2;
  return {
    x: Math.round(clamp((anchor.x - centerX) * ANCHOR_PULL, -MAX_OFFSET_X, MAX_OFFSET_X)),
    y: Math.round(clamp((anchor.y - centerY) * ANCHOR_PULL, -MAX_OFFSET_Y, MAX_OFFSET_Y)),
    scale: ANCHOR_SCALE,
  };
}

interface WindowEntry {
  phase: WindowMotionPhase;
  token: number;
  timerId: number | null;
}

export class WindowMotionController {
  private readonly entries = new Map<string, WindowEntry>();
  private nextToken = 1;

  constructor(
    initialOpen: ReadonlyMap<string, boolean>,
    private readonly timers: MotionTimerHost,
    private readonly isReducedMotion: () => boolean,
    private readonly onPhaseChange: (id: string, snapshot: WindowMotionSnapshot) => void,
  ) {
    for (const [id, open] of initialOpen) {
      this.register(id, open);
    }
  }

  register(id: string, open: boolean): void {
    this.entries.set(id, { phase: open ? "open" : "closed", token: 0, timerId: null });
  }

  phaseOf(id: string): WindowMotionPhase {
    return this.entries.get(id)?.phase ?? "closed";
  }

  tokenOf(id: string): number {
    return this.entries.get(id)?.token ?? 0;
  }

  isInteractive(id: string): boolean {
    const phase = this.phaseOf(id);
    return phase === "opening" || phase === "open";
  }

  open(id: string, fromAnchor: boolean): WindowMotionSnapshot | null {
    const entry = this.entryOf(id);
    if (entry.phase === "open" || entry.phase === "opening") return null;
    const wasVisible = entry.phase === "closing";
    return this.begin(id, entry, "opening", fromAnchor, wasVisible);
  }

  close(id: string, fromAnchor: boolean): WindowMotionSnapshot | null {
    const entry = this.entryOf(id);
    if (entry.phase === "closed" || entry.phase === "closing") return null;
    return this.begin(id, entry, "closing", fromAnchor, true);
  }

  finish(id: string, token: number): boolean {
    const entry = this.entries.get(id);
    if (!entry || entry.token !== token) return false;
    if (entry.phase !== "opening" && entry.phase !== "closing") return false;
    this.clearTimer(entry);
    const nextPhase: WindowMotionPhase = entry.phase === "opening" ? "open" : "closed";
    entry.phase = nextPhase;
    this.onPhaseChange(id, { phase: nextPhase, token, fromAnchor: false, wasVisible: true });
    return true;
  }

  dispose(): void {
    for (const entry of this.entries.values()) this.clearTimer(entry);
  }

  private entryOf(id: string): WindowEntry {
    const existing = this.entries.get(id);
    if (existing) return existing;
    const created: WindowEntry = { phase: "closed", token: 0, timerId: null };
    this.entries.set(id, created);
    return created;
  }

  private begin(
    id: string,
    entry: WindowEntry,
    phase: "opening" | "closing",
    fromAnchor: boolean,
    wasVisible: boolean,
  ): WindowMotionSnapshot {
    this.clearTimer(entry);
    const token = this.nextToken++;
    entry.phase = phase;
    entry.token = token;
    const duration = this.durationFor(phase);
    entry.timerId = this.timers.schedule(() => {
      entry.timerId = null;
      this.finish(id, token);
    }, duration + MOTION_TIMING.fallbackBufferMs);
    const snapshot: WindowMotionSnapshot = { phase, token, fromAnchor, wasVisible };
    this.onPhaseChange(id, snapshot);
    return snapshot;
  }

  private durationFor(phase: "opening" | "closing"): number {
    if (this.isReducedMotion()) {
      return phase === "opening" ? MOTION_TIMING.reducedOpenMs : MOTION_TIMING.reducedCloseMs;
    }
    return phase === "opening" ? MOTION_TIMING.openMs : MOTION_TIMING.closeMs;
  }

  private clearTimer(entry: WindowEntry): void {
    if (entry.timerId === null) return;
    this.timers.cancel(entry.timerId);
    entry.timerId = null;
  }
}
