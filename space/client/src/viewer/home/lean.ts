// @ts-nocheck
import type { Size } from "./cover-geometry";

export const LEAN_DEGREES = 0.5;

const SPARE = 0.001;

export function coveringScale({ width, height }: Size, degrees = LEAN_DEGREES): number {
  const longSide = Math.max(width / height, height / width);
  return 1 + longSide * Math.sin((degrees * Math.PI) / 180) + SPARE;
}

export function leanTransform(side: "left" | "right" | null, view: Size): string {
  if (!side || view.width === 0 || view.height === 0) return "rotate(0deg) scale(1)";
  return `rotate(${side === "left" ? -LEAN_DEGREES : LEAN_DEGREES}deg) scale(${coveringScale(view).toFixed(4)})`;
}
