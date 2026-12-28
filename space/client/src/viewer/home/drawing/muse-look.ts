// @ts-nocheck
import { paintedStroke, PAPER, type Stroke } from "./contract.js";
import { paintStrokePicture } from "./paint.js";
import { clamp, colorNamed, distance, INK_WIDTH, interpolatePoint, mix, polygon } from "./stroke-geometry.js";
import { lengthsOf, pathHead, samePoint, smoothStroke, type Point } from "./strokes.js";
import { DRAWING_GAME_TITLE } from "./title";

export interface DrawingLook {
  spacing: number;
  brushWidth: number;
  undercoat: number;
  pigment: number;
  pressure: number;
  edge: number;
  spill: number;
  rowWobble: number;
  turnRate: number;
  grain: number;
  outlineWobble: number;
  outlinePressure: number;
  outlineOpacity: number;
  tip: number;
}

export const LOOKS = {
  pencil: {
    spacing: 0.90, brushWidth: 0.68, undercoat: 0.27, pigment: 0.75, pressure: 0.48,
    edge: 0.53, spill: 0.49, rowWobble: 0.23, turnRate: 0.67, grain: 0.16, outlineWobble: 0.34,
    outlinePressure: 0.15, outlineOpacity: 0.94, tip: 0.67,
  },
  crayon: {
    spacing: 2.02, brushWidth: 2.68, undercoat: 0.28, pigment: 0.90, pressure: 0.53,
    edge: 0.75, spill: 0.84, rowWobble: 0.39, turnRate: 0.48, grain: 0.84, outlineWobble: 0.53,
    outlinePressure: 0.20, outlineOpacity: 0.96, tip: 0.72,
  },
  marker: {
    spacing: 2.79, brushWidth: 3.30, undercoat: 0.30, pigment: 0.79, pressure: 0.23,
    edge: 0.65, spill: 0.66, rowWobble: 0.21, turnRate: 0.23, grain: 0, outlineWobble: 0.29,
    outlinePressure: 0.12, outlineOpacity: 0.98, tip: 0.35,
  },
} as const satisfies Record<string, DrawingLook>;

interface PressurePoint extends Point {
  radius: number;
}

interface Track {
  points: PressurePoint[];
  lengths: number[];
  shape: Path2D;
}

interface Mark {
  track: Track;
  alpha: number;
  from: number;
  to: number;
  grain: Path2D | null;
}

interface Row {
  end: number;
  from: number;
  to: number;
  marks: Mark[];
  turn: Track | null;
}

interface Fill {
  shape: Path2D;
  pigmentBounds: Path2D;
  cos: number;
  sin: number;
  low: number;
  high: number;
  top: number;
  bottom: number;
  rows: Row[];
  base: string;
  color: string;
  solid: boolean;
}

interface Layer {
  outline: Track;
  outlineColor: string;
  outlineGrain: Path2D | null;
  fill: Fill | null;
  fillTime: number;
  start: number;
  end: number;
}

interface FrameCache {
  layers: readonly Layer[];
  paper: HTMLCanvasElement;
  context: CanvasRenderingContext2D;
  done: number;
  pigment: PigmentBuffer | null;
}

interface PigmentBuffer {
  fill: Fill;
  context: CanvasRenderingContext2D;
  rows: number;
}

const FRAME_BUDGET_MS = 5;
const ROWS_PER_BATCH = 4;
const MOST_FAILED_PAINTS = 3;
interface Job {
  step(): boolean;
  fail(error: unknown): void;
}

const jobs: Job[] = [];
const pending = new WeakMap<HTMLCanvasElement, object>();

function workFrame(): void {
  const until = performance.now() + FRAME_BUDGET_MS;
  do {
    const job = jobs[0]!;
    try {
      if (job.step()) jobs.shift();
    } catch (error) {
      jobs.shift();
      job.fail(error);
    }
  } while (jobs.length > 0 && performance.now() < until);
  if (jobs.length > 0) requestAnimationFrame(workFrame);
}

function schedule(step: Job["step"], fail: Job["fail"]): void {
  if (jobs.length === 0) requestAnimationFrame(workFrame);
  jobs.push({ step, fail });
}

const WHITE = "#ffffff";
const TOP_ANGLE = 0.83;
const LEAST_ANGLE = 0.33;
const interpolatePressure = (a: PressurePoint, b: PressurePoint, t: number): PressurePoint => ({
  ...interpolatePoint(a, b, t), radius: mix(a.radius, b.radius, t),
});

function randomFor(stroke: ReturnType<typeof paintedStroke>): () => number {
  const signature = JSON.stringify([stroke.points, stroke.color ?? "black", stroke.width ?? INK_WIDTH, stroke.fill ?? null]);
  let seed = 2166136261;
  for (let i = 0; i < signature.length; i++) seed = Math.imul(seed ^ signature.charCodeAt(i), 16777619);
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let value = Math.imul(seed ^ (seed >>> 15), seed | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function ribbon(points: readonly PressurePoint[], tip: number): Path2D {
  const path = new Path2D();
  if (!points.length) return path;
  if (points.length === 1) {
    const { x, y, radius } = points[0]!;
    path.arc(x, y, radius, 0, Math.PI * 2);
    return path;
  }
  const right: Point[] = [];
  const angles: number[] = [];
  for (let i = 0; i < points.length; i++) {
    const point = points[i]!;
    const a = points[i - 1] ?? point;
    const b = points[i + 1] ?? point;
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    angles.push(angle);
    const nx = -Math.sin(angle) * point.radius;
    const ny = Math.cos(angle) * point.radius;
    if (i === 0) path.moveTo(point.x + nx, point.y + ny);
    else path.lineTo(point.x + nx, point.y + ny);
    right.push({ x: point.x - nx, y: point.y - ny });
  }
  const last = points.at(-1)!;
  const endAngle = angles.at(-1)!;
  path.quadraticCurveTo(last.x + Math.cos(endAngle) * last.radius * tip * 2,
    last.y + Math.sin(endAngle) * last.radius * tip * 2, right.at(-1)!.x, right.at(-1)!.y);
  for (let i = right.length - 2; i >= 0; i--) path.lineTo(right[i]!.x, right[i]!.y);
  const first = points[0]!;
  path.quadraticCurveTo(first.x - Math.cos(angles[0]!) * first.radius * tip * 2,
    first.y - Math.sin(angles[0]!) * first.radius * tip * 2, first.x - Math.sin(angles[0]!) * first.radius,
    first.y + Math.cos(angles[0]!) * first.radius);
  path.closePath();
  return path;
}

function trackOf(points: PressurePoint[], tip: number): Track {
  return { points, lengths: lengthsOf(points), shape: ribbon(points, tip) };
}

function outlineOf(path: Point[], width: number, look: DrawingLook, random: () => number): Track {
  const first = path[0];
  if (!first) return trackOf([], look.tip);
  const length = lengthsOf(path).at(-1)!;
  const detail = clamp(length / 17, 0.13, 1);
  const amplitude = look.outlineWobble * detail;
  const phase = random() * Math.PI * 2;
  const drift = random() * 0.8 + 0.62;
  const points = [first];
  for (let i = 1; i < path.length; i++) {
    const start = points.at(-1)!;
    const end = path[i]!;
    const steps = Math.ceil(distance(start, end) / 1.15);
    for (let j = 1; j <= steps; j++) points.push(interpolatePoint(start, end, j / steps));
  }
  const lengths = lengthsOf(points);
  const closed = points.length > 2 && samePoint(points[0]!, points.at(-1)!);
  return trackOf(points.map((p, i) => {
    const a = points[i - 1] ?? p;
    const b = points[i + 1] ?? p;
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    const along = lengths[i]!;
    const displace = amplitude * (Math.sin(along * 0.30 * drift + phase) + 0.18 * Math.sin(along * 1.07 + phase * 1.6));
    const tail = closed ? clamp(1 - (length - along) / 3.8, 0, 1) * amplitude * 1.2 : 0;
    const pressure = 1 + look.outlinePressure * detail * (0.83 * Math.sin(along * 0.27 + phase) + 0.17 * Math.cos(along * 1.08 + phase));
    return {
      x: p.x - Math.sin(angle) * (displace + tail) + Math.cos(angle) * tail,
      y: p.y + Math.cos(angle) * (displace + tail) + Math.sin(angle) * tail,
      radius: width * 0.5 * pressure,
    };
  }), Math.max(0.64, look.tip));
}

function crossSections(points: Point[], y: number): number[] {
  const hits: number[] = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    if ((a.y > y) !== (b.y > y)) hits.push(mix(a.x, b.x, (y - a.y) / (b.y - a.y)));
  }
  return hits.sort((a, b) => a - b);
}

function signedArea(points: readonly Point[]): number {
  return points.reduce((sum, a, i) => {
    const b = points[(i + 1) % points.length]!;
    return sum + a.x * b.y - a.y * b.x;
  }, 0) / 2;
}

function outsideCoat(points: readonly Point[], area: number, spill: number): Path2D {
  const sign = Math.sign(area);
  const vertices = points.filter((point, i) => !samePoint(point, points[(i + 1) % points.length]!));
  const normals = vertices.map((a, i) => {
    const b = vertices[(i + 1) % vertices.length]!;
    const length = distance(a, b);
    return { x: sign * (b.y - a.y) / length, y: sign * (a.x - b.x) / length };
  });
  return polygon(vertices.map((point, i) => {
    const into = normals.at(i - 1)!;
    const out = normals[i]!;
    const join = Math.max(1.2, 1 + into.x * out.x + into.y * out.y);
    return {
      x: point.x + spill * (into.x + out.x) / join,
      y: point.y + spill * (into.y + out.y) / join,
    };
  }));
}

function paperTint(color: string, pigment: number): string {
  const channels = [1, 3, 5].map((start) => Math.round(mix(255, Number.parseInt(color.slice(start, start + 2), 16), pigment)));
  return `rgb(${channels.join(",")})`;
}

function grainAlong(points: PressurePoint[], strength: number, random: () => number): Path2D | null {
  if (strength === 0) return null;
  const shape = new Path2D();
  const phase = random() * Math.PI * 2;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const length = distance(a, b);
    if (length === 0) continue;
    const nx = -(b.y - a.y) / length;
    const ny = (b.x - a.x) / length;
    const slots = Math.ceil(length * strength * (1.2 + a.radius * 1.45));
    const density = strength * (0.75 + 0.25 * Math.cos(a.x * 0.32 + a.y * 0.28 + phase));
    const direction = Math.atan2(b.y - a.y, b.x - a.x);
    for (let j = 0; j < slots; j++) {
      if (random() > density) continue;
      const t = (j + random()) / slots;
      const radius = mix(0.042, 0.23, random() ** 1.42) * (0.52 + strength);
      const across = (random() * 2 - 1) * mix(a.radius, b.radius, t) * 0.90;
      const x = mix(a.x, b.x, t) + across * nx;
      const y = mix(a.y, b.y, t) + across * ny;
      const long = radius * mix(1, 3.4, random());
      const angle = direction + (random() - 0.5) * 0.46;
      shape.moveTo(x + long * Math.cos(angle), y + long * Math.sin(angle));
      shape.ellipse(x, y, long, radius, angle, 0, Math.PI * 2);
    }
  }
  return shape;
}

function markOf(
  from: number, to: number, y: number, row: number, look: DrawingLook, random: () => number,
): Mark {
  const width = look.brushWidth * (1 + look.pressure * (random() - 0.5));
  const phase = random() * Math.PI * 2;
  const count = Math.max(1, Math.ceil(Math.abs(to - from) / 2.4));
  const points = Array.from({ length: count + 1 }, (_, i) => {
    const x = mix(from, to, i / count);
    const pressure = 1 + look.pressure * (0.50 * Math.sin(x * 0.24 + phase) + 0.50 * (random() * 2 - 1));
    return {
      x,
      y: y + look.rowWobble * (Math.sin(x * 0.12 + phase) + 0.32 * (random() * 2 - 1)),
      radius: width * 0.5 * pressure * (i === 0 || i === count ? 0.83 : 1),
    };
  });
  const alpha = clamp(look.pigment * (0.95 + look.pressure * (0.55 * Math.sin(row * 0.63) + random() - 0.5)), 0, 1);
  return { track: trackOf(points, look.tip), alpha, from, to, grain: grainAlong(points, look.grain, random) };
}

function turnBetween(
  previous: Mark | undefined, next: Mark | undefined, look: DrawingLook, random: () => number,
): Track | null {
  if (!previous || !next || random() > look.turnRate) return null;
  const a = previous.track.points.at(-1)!;
  const b = next.track.points[0]!;
  if (Math.abs(a.x - b.x) > look.spacing * 1.9 || Math.abs(a.y - b.y) > look.spacing * 1.8) return null;
  const bend = Math.sign(previous.to - previous.from) * look.spacing * mix(0.25, 0.69, random());
  const endRadius = Math.min(a.radius, b.radius) * 0.83;
  return trackOf([
    { ...a, radius: endRadius },
    { x: mix(a.x, b.x, 0.28) + bend, y: mix(a.y, b.y, 0.29), radius: endRadius * 0.85 },
    { x: mix(a.x, b.x, 0.72) + bend, y: mix(a.y, b.y, 0.71), radius: endRadius * 0.85 },
    { ...b, radius: endRadius },
  ], look.tip);
}

function* fillOf(path: Point[], color: string, look: DrawingLook, random: () => number): Generator<void, Fill> {
  const angle = mix(LEAST_ANGLE, TOP_ANGLE, random()) * (random() < 0.5 ? -1 : 1);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const turned = path.map(({ x, y }) => ({ x: x * cos + y * sin, y: y * cos - x * sin }));
  const xs = turned.map(({ x }) => x);
  const ys = turned.map(({ y }) => y);
  const low = Math.min(...xs);
  const high = Math.max(...xs);
  const top = Math.min(...ys);
  const bottom = Math.max(...ys);
  const area = signedArea(path);
  const solid = color === WHITE || Math.abs(area) < 25 || Math.min(high - low, bottom - top) < 7.2;
  const count = solid ? 1 : Math.max(1, Math.ceil((bottom - top) / look.spacing));
  const step = (bottom - top) / count;
  const rows: Row[] = [];
  const flip = random() < 0.5;
  for (let i = 0; i < count; i++) {
    const center = top + step * (i + 0.5 + (random() - 0.5) * 0.43);
    const forward = (i % 2 === 0) !== flip;
    const marks: Mark[] = [];
    const hits = crossSections(turned, center);
    for (let j = 0; !solid && j + 1 < hits.length; j += 2) {
      const index = forward ? j : hits.length - j - 2;
      const a = hits[index]!;
      const b = hits[index + 1]!;
      const edge = Math.min(look.edge, (b - a) * 0.21);
      const start = a + edge * mix(-0.24, 1.65, random());
      const end = b - edge * mix(-0.24, 1.65, random());
      if (end - start < 0.12) continue;
      const from = forward ? start : end;
      const to = forward ? end : start;
      if (look.brushWidth < 1 && Math.abs(to - from) > 17 && random() < 0.57) {
        const split = mix(0.24, 0.76, random());
        marks.push(markOf(from, mix(from, to, split + 0.045), center, i, look, random));
        marks.push(markOf(mix(from, to, split - 0.045), to, center + step * (random() - 0.5) * 0.60, i, look, random));
      } else marks.push(markOf(from, to, center, i, look, random));
    }
    const turn = turnBetween(rows.at(-1)?.marks.at(-1), marks[0], look, random);
    rows.push({ end: top + step * (i + 1), from: forward ? low : high, to: forward ? high : low, marks, turn });
    yield;
  }
  const tint = Math.max(look.undercoat, color === colorNamed("black") ? 0.49 : color === colorNamed("skin") ? 0.44 : 0);
  const shape = polygon(path);
  return {
    shape, pigmentBounds: solid ? shape : outsideCoat(path, area, look.spill), cos, sin,
    low, high, top, bottom, rows, base: solid ? color : paperTint(color, tint), color, solid,
  };
}

function* layersOf(strokes: readonly Stroke[], look: DrawingLook): Generator<void, Layer[]> {
  const layers: Layer[] = [];
  let spent = 0;
  for (const stroke of strokes) {
    const form = paintedStroke(stroke);
    const path = smoothStroke(form.points);
    if (!path.length) continue;
    const random = randomFor(form);
    const width = form.width && form.width > 0 && Number.isFinite(form.width) ? form.width : INK_WIDTH;
    const outline = outlineOf(path, width, look, random);
    const fill = form.fill && path.length >= 3 ? yield* fillOf(path, colorNamed(form.fill), look, random) : null;
    const length = outline.lengths.at(-1)!;
    const outlineTime = Math.max(8, length * 0.53);
    const fillTime = fill ? Math.max(4, Math.sqrt((fill.high - fill.low) * (fill.bottom - fill.top)) * 0.95) : 0;
    const weight = outlineTime + fillTime;
    const outlineColor = colorNamed(form.color);
    const outlineGrain = look.grain > 0.5 && width > 2.2 && length > 12 && outlineColor !== WHITE
      ? grainAlong(outline.points, look.grain * 0.83, random) : null;
    layers.push({
      outline, outlineColor: outlineColor === WHITE ? WHITE : paperTint(outlineColor, look.outlineOpacity),
      outlineGrain, fill, fillTime: fillTime / weight, start: spent, end: spent + weight,
    });
    spent += weight;
    yield;
  }
  for (const layer of layers) {
    layer.start /= spent;
    layer.end /= spent;
  }
  return layers;
}

function trackHead(track: Track, share: number, tip: number): Path2D {
  return share >= 1 ? track.shape : ribbon(pathHead(track.points, track.lengths, share, interpolatePressure), tip);
}

function paintGrain(context: CanvasRenderingContext2D, grain: Path2D, shape: Path2D, color: string, alpha: number): void {
  context.save();
  context.clip(shape);
  context.fillStyle = color;
  context.globalAlpha = alpha;
  context.fill(grain);
  context.restore();
}

function paintCoat(context: CanvasRenderingContext2D, fill: Fill, share: number): void {
  const step = share * fill.rows.length;
  const completed = Math.floor(step);
  const current = fill.rows[completed];
  const frontier = current ? mix(current.from, current.to, step - completed) : 0;
  const completedY = completed ? fill.rows[completed - 1]!.end : fill.top;
  const padding = 0.01;

  context.save();
  context.clip(fill.shape, "evenodd");
  context.transform(fill.cos, fill.sin, -fill.sin, fill.cos, 0, 0);
  context.fillStyle = fill.base;
  context.beginPath();
  if (!current || fill.solid) {
    context.rect(fill.low - padding, fill.top - padding, fill.high - fill.low + padding * 2, completedY - fill.top + padding);
  } else if (completed) {
    const stepSize = current.end - completedY;
    context.moveTo(fill.low - padding, fill.top - padding);
    context.lineTo(fill.high + padding, fill.top - padding);
    for (let x = fill.high + padding; x > fill.low - padding; x -= 1.7) {
      context.lineTo(x, completedY + 0.29 * stepSize * Math.sin(x * 0.28 + completedY * 0.42));
    }
    context.lineTo(fill.low - padding, completedY);
    context.closePath();
  }
  if (current) context.rect(Math.min(current.from, frontier), completedY - (fill.solid ? 0 : 0.38 * (current.end - completedY)),
    Math.abs(frontier - current.from), (current.end - completedY) * (fill.solid ? 1 : 1.38));
  context.fill();
  context.restore();
}

function paintRows(
  context: CanvasRenderingContext2D, fill: Fill, look: DrawingLook, start: number, end: number, step: number,
): void {
  const completed = Math.floor(step);
  const current = fill.rows[completed];
  const frontier = current ? mix(current.from, current.to, step - completed) : 0;
  context.save();
  context.clip(fill.pigmentBounds, "evenodd");
  context.transform(fill.cos, fill.sin, -fill.sin, fill.cos, 0, 0);
  for (let i = start; i < end; i++) {
    const row = fill.rows[i]!;
    if (row.turn && step > i) {
      context.fillStyle = fill.color;
      context.globalAlpha = look.pigment * 0.68;
      context.fill(trackHead(row.turn, (step - i) * 6, look.tip));
    }
    for (const mark of row.marks) {
      const progress = i < completed ? 1 : clamp((frontier - mark.from) / (mark.to - mark.from), 0, 1);
      if (progress <= 0) continue;
      const shape = trackHead(mark.track, progress, look.tip);
      context.fillStyle = fill.color;
      context.globalAlpha = mark.alpha;
      context.fill(shape);
      if (mark.grain) paintGrain(context, mark.grain, shape, fill.base, 0.67);
    }
  }
  context.restore();
}

function bufferFor(canvas: HTMLCanvasElement, alpha: boolean): CanvasRenderingContext2D {
  const paper = canvas.ownerDocument.createElement("canvas");
  paper.width = canvas.width;
  paper.height = canvas.height;
  const context = paper.getContext("2d", { alpha, willReadFrequently: true })!;
  context.setTransform(paper.width / PAPER, 0, 0, paper.height / PAPER, 0, 0);
  return context;
}

function pigmentFor(frame: FrameCache, fill: Fill, completed: number): PigmentBuffer {
  const pigment = frame.pigment ?? { fill, context: bufferFor(frame.paper, true), rows: 0 };
  if (pigment.fill !== fill || pigment.rows > completed) {
    pigment.context.clearRect(0, 0, PAPER, PAPER);
    pigment.fill = fill;
    pigment.rows = 0;
  }
  frame.pigment = pigment;
  return pigment;
}

function cacheRows(pigment: PigmentBuffer, look: DrawingLook, through: number): void {
  if (through <= pigment.rows) return;
  paintRows(pigment.context, pigment.fill, look, pigment.rows, through, through);
  pigment.rows = through;
}

function composePigment(context: CanvasRenderingContext2D, pigment: PigmentBuffer): void {
  if (!pigment.rows) return;
  context.save();
  context.resetTransform();
  context.drawImage(pigment.context.canvas, 0, 0);
  context.restore();
}

function paintFill(context: CanvasRenderingContext2D, frame: FrameCache, fill: Fill, share: number, look: DrawingLook): void {
  paintCoat(context, fill, share);
  if (fill.solid) return;
  const step = share * fill.rows.length;
  const completed = Math.floor(step);
  const pigment = pigmentFor(frame, fill, completed);
  cacheRows(pigment, look, completed);
  composePigment(context, pigment);
  if (completed < fill.rows.length) paintRows(context, fill, look, completed, completed + 1, step);
}

function paintLayer(context: CanvasRenderingContext2D, frame: FrameCache, layer: Layer, share: number, look: DrawingLook): void {
  const line = Math.min(1, share / (1 - layer.fillTime));
  if (layer.fill && line === 1) {
    const fill = share >= 1 ? 1 : clamp((share - (1 - layer.fillTime)) / layer.fillTime, 0, 1);
    if (fill > 0) paintFill(context, frame, layer.fill, fill, look);
  }
  const shape = trackHead(layer.outline, line, Math.max(0.64, look.tip));
  context.fillStyle = layer.outlineColor;
  context.fill(shape);
  if (layer.outlineGrain) paintGrain(context, layer.outlineGrain, shape, WHITE, 0.29);
}

function clearPaper(context: CanvasRenderingContext2D): void {
  const { width, height } = context.canvas;
  context.resetTransform();
  context.fillStyle = WHITE;
  context.fillRect(0, 0, width, height);
  context.setTransform(width / PAPER, 0, 0, height / PAPER, 0, 0);
}

interface Prepared {
  steps: Generator<void, Layer[]>;
  layers?: Layer[];
  ready?: Promise<void>;
  failure?: { error: unknown };
  failedPaints: number;
}

const onOneLine = (error: unknown): string => String(error).replaceAll(/\s+/g, " ");

function warnPlain(error: unknown): void {
  console.warn(`${DRAWING_GAME_TITLE}: 손그림을 그리지 못해 단순한 획으로 보여 줘요. ${onOneLine(error)}`);
}

function countFailedPaint(prepared: Prepared, error: unknown): void {
  if (prepared.failure) return;
  prepared.failedPaints += 1;
  if (prepared.failedPaints === 1) warnPlain(error);
  if (prepared.failedPaints === MOST_FAILED_PAINTS) prepared.failure = { error };
}

function prepareStep(prepared: Prepared): boolean {
  if (prepared.failure) throw prepared.failure.error;
  if (prepared.layers) return true;
  let next: IteratorResult<void, Layer[]>;
  try {
    next = prepared.steps.next();
  } catch (error) {
    prepared.failure = { error };
    warnPlain(error);
    throw error;
  }
  if (!next.done) return false;
  prepared.layers = next.value;
  return true;
}

function* finishLayers(frame: FrameCache, share: number, look: DrawingLook): Generator<void> {
  let layer = frame.layers[frame.done];
  while (layer && layer.end <= share) {
    const fill = layer.fill;
    if (fill && !fill.solid) {
      const pigment = pigmentFor(frame, fill, fill.rows.length);
      while (pigment.rows < fill.rows.length) {
        cacheRows(pigment, look, Math.min(pigment.rows + ROWS_PER_BATCH, fill.rows.length));
        yield;
      }
    }
    paintLayer(frame.context, frame, layer, 1, look);
    layer = frame.layers[++frame.done];
    yield;
  }
}

function showFrame(context: CanvasRenderingContext2D, frame: FrameCache, share: number, look: DrawingLook): void {
  context.save();
  context.resetTransform();
  context.globalAlpha = 1;
  context.globalCompositeOperation = "source-over";
  context.drawImage(frame.paper, 0, 0);
  const active = frame.layers[frame.done];
  if (active && share > active.start) {
    context.setTransform(context.canvas.width / PAPER, 0, 0, context.canvas.height / PAPER, 0, 0);
    paintLayer(context, frame, active, (share - active.start) / (active.end - active.start), look);
  }
  context.restore();
}

export function createMusePainter(look: DrawingLook) {
  const material = { ...look };
  const prepared = new WeakMap<readonly Stroke[], Prepared>();
  const frames = new WeakMap<HTMLCanvasElement, FrameCache>();

  function preparation(strokes: readonly Stroke[]): Prepared {
    const known = prepared.get(strokes);
    if (known) return known;
    const next: Prepared = { steps: layersOf(strokes, material), failedPaints: 0 };
    prepared.set(strokes, next);
    return next;
  }

  function prepare(strokes: readonly Stroke[]): Promise<void> {
    const work = preparation(strokes);
    if (work.failure) return Promise.reject(work.failure.error);
    if (work.layers) return Promise.resolve();
    return work.ready ??= new Promise((resolve, reject) => {
      schedule(() => {
        if (!prepareStep(work)) return false;
        resolve();
        return true;
      }, reject);
    });
  }

  function paintPlain(canvas: HTMLCanvasElement, strokes: readonly Stroke[], shown: number): void {
    try {
      frames.delete(canvas);
      canvas.width = Number(canvas.width);
      canvas.getContext("2d", { willReadFrequently: true });
      paintStrokePicture(canvas, strokes, shown);
    } catch (error) {
      console.warn(`${DRAWING_GAME_TITLE}: 단순한 획으로도 그리지 못했어요. ${onOneLine(error)}`);
    }
  }

  function frameFor(canvas: HTMLCanvasElement, layers: readonly Layer[], share: number): FrameCache {
    let frame = frames.get(canvas);
    if (!frame || frame.paper.width !== canvas.width || frame.paper.height !== canvas.height) {
      const context = bufferFor(canvas, false);
      clearPaper(context);
      frame = { layers, paper: context.canvas, context, done: 0, pigment: null };
      frames.set(canvas, frame);
    } else if (frame.layers !== layers || (frame.done > 0 && layers[frame.done - 1]!.end > share)) {
      clearPaper(frame.context);
      frame.layers = layers;
      frame.done = 0;
    }
    return frame;
  }

  function paint(canvas: HTMLCanvasElement, strokes: readonly Stroke[], shown = 1): void {
    pending.delete(canvas);
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context || canvas.width === 0 || canvas.height === 0) return;
    const share = clamp(shown || 0, 0, 1);
    if (share === 0) {
      clearPaper(context);
      return;
    }
    const work = preparation(strokes);
    try {
      while (!prepareStep(work)) continue;
      const frame = frameFor(canvas, work.layers!, share);
      for (const step of finishLayers(frame, share, material)) void step;
      showFrame(context, frame, share, material);
      work.failedPaints = 0;
    } catch (error) {
      countFailedPaint(work, error);
      paintPlain(canvas, strokes, share);
    }
  }

  function finish(canvas: HTMLCanvasElement, strokes: readonly Stroke[]): Promise<void> {
    const ticket = {};
    pending.set(canvas, ticket);
    if (canvas.width === 0 || canvas.height === 0) return Promise.resolve();
    return new Promise((resolve) => {
      const fallBack = (error: unknown): void => {
        if (pending.get(canvas) === ticket) {
          countFailedPaint(preparation(strokes), error);
          paintPlain(canvas, strokes, 1);
          pending.delete(canvas);
        }
        resolve();
      };
      prepare(strokes).then(() => {
        const layers = preparation(strokes).layers!;
        let frame: FrameCache;
        let steps: Generator<void> | undefined;
        schedule(() => {
          if (pending.get(canvas) === ticket) {
            if (!steps || frame.paper.width !== canvas.width || frame.paper.height !== canvas.height) {
              frame = frameFor(canvas, layers, 1);
              steps = finishLayers(frame, 1, material);
            }
            if (!steps.next().done) return false;
            const context = canvas.getContext("2d", { willReadFrequently: true });
            if (context) showFrame(context, frame, 1, material);
            preparation(strokes).failedPaints = 0;
            pending.delete(canvas);
          }
          resolve();
          return true;
        }, fallBack);
      }).catch(fallBack);
    });
  }

  return Object.assign(paint, { prepare, finish });
}
