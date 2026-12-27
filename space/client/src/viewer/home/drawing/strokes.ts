// @ts-nocheck
import type { Stroke } from "./contract";

export interface Point {
  x: number;
  y: number;
}

const STEPS_PER_CURVE = 8;
const LEAST_SHARE = 0.03;

const pointsOf = (stroke: Stroke): Point[] =>
  Array.from({ length: Math.floor(stroke.length / 2) }, (_, index) => ({ x: stroke[index * 2]!, y: stroke[index * 2 + 1]! }));

const isSame = (left: Point, right: Point): boolean => left.x === right.x && left.y === right.y;

function splitAtCorners(points: readonly Point[]): Point[][] {
  const parts: Point[][] = [[]];
  points.forEach((point, index) => {
    const before = points[index - 1];
    if (before && isSame(before, point)) parts.push([point]);
    else parts.at(-1)!.push(point);
  });
  return parts.filter((part) => part.length > 1);
}

function curveThrough(points: readonly Point[]): Point[] {
  if (points.length < 3) return [...points];
  const isClosed = isSame(points[0]!, points.at(-1)!);
  const at = (index: number): Point => {
    if (index < 0) return isClosed ? points.at(-2)! : points[0]!;
    if (index >= points.length) return isClosed ? points[1]! : points.at(-1)!;
    return points[index]!;
  };
  const curve: Point[] = [points[0]!];
  for (let index = 0; index < points.length - 1; index++) {
    const [p0, p1, p2, p3] = [at(index - 1), at(index), at(index + 1), at(index + 2)];
    for (let step = 1; step <= STEPS_PER_CURVE; step++) {
      const t = step / STEPS_PER_CURVE;
      const mix = (a: number, b: number, c: number, d: number): number =>
        0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
      curve.push({ x: mix(p0.x, p1.x, p2.x, p3.x), y: mix(p0.y, p1.y, p2.y, p3.y) });
    }
  }
  return curve;
}

export function smoothStroke(stroke: Stroke): Point[] {
  const parts = splitAtCorners(pointsOf(stroke)).map(curveThrough);
  return parts.flatMap((part, index) => (index === 0 ? part : part.slice(1)));
}

export function pathLength(points: readonly Point[]): number {
  return points.reduce((sum, point, index) => (index === 0 ? 0 : sum + Math.hypot(point.x - points[index - 1]!.x, point.y - points[index - 1]!.y)), 0);
}

export function headOfPath(points: readonly Point[], share: number): Point[] {
  if (share >= 1) return [...points];
  if (share <= 0 || points.length === 0) return [];
  let left = pathLength(points) * share;
  const head = [points[0]!];
  for (let index = 1; index < points.length; index++) {
    const from = points[index - 1]!;
    const to = points[index]!;
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    if (length >= left) {
      const part = length === 0 ? 0 : left / length;
      head.push({ x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part });
      return head;
    }
    head.push(to);
    left -= length;
  }
  return head;
}

export function strokeShares(paths: readonly (readonly Point[])[], shown: number): number[] {
  if (shown >= 1) return paths.map(() => 1);
  const lengths = paths.map(pathLength);
  const total = lengths.reduce((sum, length) => sum + length, 0) || 1;
  const weights = lengths.map((length) => Math.max(LEAST_SHARE, length / total));
  const all = weights.reduce((sum, weight) => sum + weight, 0);
  let spent = 0;
  return weights.map((weight) => {
    const start = spent / all;
    spent += weight;
    return Math.min(1, Math.max(0, (shown - start) / (weight / all)));
  });
}
