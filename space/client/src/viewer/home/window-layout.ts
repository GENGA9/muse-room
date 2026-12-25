// @ts-nocheck
import { clamp } from "../math";
import type { Size } from "./cover-geometry";
import { isRecord } from "./storage";

export interface WindowSpot {
  x: number;
  y: number;
}

export interface WindowMemory extends WindowSpot {
  id: string;
  open: boolean;
  moved?: boolean;
  docks?: boolean;
  offDock?: boolean;
}

export const DESK_MARGIN = 8;

function freeSpace(desk: Size, size: Size): { x: number; y: number } {
  return {
    x: Math.max(0, desk.width - size.width - DESK_MARGIN * 2),
    y: Math.max(0, desk.height - size.height - DESK_MARGIN * 2),
  };
}

export function spotToPixels({ x, y }: WindowSpot, desk: Size, size: Size): { left: number; top: number } {
  const free = freeSpace(desk, size);
  return { left: DESK_MARGIN + x * free.x, top: DESK_MARGIN + y * free.y };
}

export function pixelsToSpot(left: number, top: number, desk: Size, size: Size): WindowSpot {
  const free = freeSpace(desk, size);
  const fraction = (offset: number, space: number) => (space > 0 ? clamp((offset - DESK_MARGIN) / space, 0, 1) : 0);
  return { x: fraction(left, free.x), y: fraction(top, free.y) };
}

export function raise(windows: WindowMemory[], id: string): WindowMemory[] {
  return [...windows.filter((entry) => entry.id !== id), ...windows.filter((entry) => entry.id === id)];
}

function isFraction(value: unknown): value is number {
  return typeof value === "number" && value >= 0 && value <= 1;
}

export function recallWindows(stored: unknown, defaults: WindowMemory[]): WindowMemory[] {
  const remembered = (Array.isArray(stored) ? stored : []).filter(
    (value): value is WindowMemory =>
      isRecord(value) &&
      defaults.some(({ id }) => id === value.id) &&
      typeof value.open === "boolean" &&
      isFraction(value.x) &&
      isFraction(value.y),
  );
  const unique = remembered.filter((entry, index) => remembered.findIndex(({ id }) => id === entry.id) === index);
  const missing = defaults.filter(({ id }) => !unique.some((entry) => entry.id === id));
  return [...missing, ...unique].map(({ id, open, x, y, moved, offDock }) => {
    const first = defaults.find((entry) => entry.id === id)!;
    const wasMoved = first.docks ? offDock === true : (moved ?? (x !== first.x || y !== first.y));
    return { id, open, x, y, ...(wasMoved === true && { moved: true }), ...(first.docks && wasMoved && { offDock: true }) };
  });
}
