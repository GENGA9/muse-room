// @ts-nocheck
export interface Point {
  x: number;
  y: number;
}

const STEPS_PER_CURVE = 8;
const LEAST_SHARE = 0.03;
const FILL_SHARE = 0.06;

const pointsOf = (stroke: readonly number[]): Point[] =>
  Array.from({ length: Math.floor(stroke.length / 2) }, (_, index) => ({ x: stroke[index * 2]!, y: stroke[index * 2 + 1]! }));

export const samePoint = (left: Point, right: Point): boolean => left.x === right.x && left.y === right.y;

function splitAtCorners(points: readonly Point[]): Point[][] {
  const parts: Point[][] = [[]];
  points.forEach((point, index) => {
    const before = points[index - 1];
    if (before && samePoint(before, point)) parts.push([point]);
    else parts.at(-1)!.push(point);
  });
  return parts.filter((part) => part.length > 1);
}

function curveThrough(points: readonly Point[]): Point[] {
  if (points.length < 3) return [...points];
  const isClosed = samePoint(points[0]!, points.at(-1)!);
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

export function smoothStroke(stroke: readonly number[]): Point[] {
  const points = pointsOf(stroke).filter(({ x, y }) => Number.isFinite(x) && Number.isFinite(y));
  const parts = splitAtCorners(points).map(curveThrough);
  if (!parts.length) return points.slice(0, 1);
  return parts.flatMap((part, index) => (index === 0 ? part : part.slice(1)));
}

export function pathLength(points: readonly Point[]): number {
  return points.reduce((sum, point, index) => (index === 0 ? 0 : sum + Math.hypot(point.x - points[index - 1]!.x, point.y - points[index - 1]!.y)), 0);
}

export function lengthsOf(points: readonly Point[]): number[] {
  let length = 0;
  return points.map((point, index) => {
    const previous = points[index - 1];
    if (previous) length += Math.hypot(point.x - previous.x, point.y - previous.y);
    return length;
  });
}

export function pathHead<T extends Point>(
  points: readonly T[], lengths: readonly number[], share: number, interpolate: (a: T, b: T, t: number) => T,
): readonly T[] {
  if (share >= 1 || points.length <= 1) return points;
  const limit = lengths.at(-1)! * share;
  const next = lengths.findIndex((length) => length > limit);
  if (next < 1) return points;
  const start = lengths[next - 1]!;
  const head = points.slice(0, next);
  if (limit > start) head.push(interpolate(points[next - 1]!, points[next]!, (limit - start) / (lengths[next]! - start)));
  return head;
}

export function headOfPath(points: readonly Point[], share: number): readonly Point[] {
  if (share <= 0) return [];
  return pathHead(points, lengthsOf(points), share, (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }));
}

const clampShare = (value: number): number => Math.min(1, Math.max(0, value));

function strokeSpans(paths: readonly (readonly Point[])[]): { start: number; size: number }[] {
  const lengths = paths.map(pathLength);
  const total = lengths.reduce((sum, length) => sum + length, 0) || 1;
  const weights = lengths.map((length) => Math.max(LEAST_SHARE, length / total));
  const all = weights.reduce((sum, weight) => sum + weight, 0);
  let spent = 0;
  return weights.map((weight) => {
    const start = spent / all;
    spent += weight;
    return { start, size: weight / all };
  });
}

export function strokeShares(paths: readonly (readonly Point[])[], shown: number): number[] {
  return strokeSpans(paths).map(({ start, size }) => (shown >= 1 ? 1 : clampShare((shown - start) / size)));
}

export interface LayerShare {
  line: number;
  fill: number;
}

export function layerShares(layers: readonly { path: readonly Point[]; fill: string | null }[], shown: number): LayerShare[] {
  const forLines = layers.some(({ fill }) => fill !== null) ? 1 - FILL_SHARE : 1;
  const lines = strokeShares(layers.map(({ path }) => path), shown / forLines);
  return strokeSpans(layers.map(({ path }) => path)).map(({ start, size }, index) => {
    const filled = shown >= 1 ? 1 : clampShare((shown - (start + size) * forLines) / FILL_SHARE);
    return { line: lines[index]!, fill: layers[index]!.fill === null ? 0 : filled * filled * (3 - 2 * filled) };
  });
}
