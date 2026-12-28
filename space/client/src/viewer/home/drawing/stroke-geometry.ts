// @ts-nocheck
import { PALETTE } from "./contract.js";
import type { Point } from "./strokes.js";

export const INK_WIDTH = 1.6;

export function colorNamed(name?: string | null): string {
  return PALETTE.find((entry) => entry.name === name)?.color ?? PALETTE[0].color;
}

export const clamp = (n: number, low: number, high: number): number => Math.min(high, Math.max(low, n));
export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
export const distance = (a: Point, b: Point): number => Math.hypot(b.x - a.x, b.y - a.y);

export const interpolatePoint = (a: Point, b: Point, t: number): Point => ({
  x: mix(a.x, b.x, t), y: mix(a.y, b.y, t),
});

export function polygon(points: readonly Point[]): Path2D {
  const path = new Path2D();
  if (!points.length) return path;
  path.moveTo(points[0]!.x, points[0]!.y);
  for (let i = 1; i < points.length; i++) path.lineTo(points[i]!.x, points[i]!.y);
  path.closePath();
  return path;
}
