// @ts-nocheck
import type { PictureRect } from "./clip-manifest";

export const SAMPLE_WIDTH = 256;
export const SAMPLE_HEIGHT = 144;
const NODE_SPACING = 4;
export const FLOW_COLUMNS = SAMPLE_WIDTH / NODE_SPACING + 1;
export const FLOW_ROWS = SAMPLE_HEIGHT / NODE_SPACING + 1;

const LEVELS = 5;
const PATCH_RADIUS = 5;
const STEPS_PER_LEVEL = 5;
const SPREADS_PER_LEVEL = 3;
const STEADINESS = 60;
const SETTLED_STEP = 0.02;

export interface Shade {
  width: number;
  height: number;
  data: Float32Array;
}

export interface PoseFlow {
  moves: Float32Array;
  longestMove: number;
  leftover: number;
}

export function shadeOf(pixels: Uint8ClampedArray, width: number, height: number): Shade {
  const data = new Float32Array(width * height);
  for (let index = 0; index < data.length; index++) {
    const at = index * 4;
    data[index] = 0.299 * pixels[at] + 0.587 * pixels[at + 1] + 0.114 * pixels[at + 2];
  }
  return { width, height, data };
}

export function differenceOf(from: Shade, to: Shade): number {
  let total = 0;
  for (let index = 0; index < from.data.length; index++) total += Math.abs(from.data[index] - to.data[index]);
  return total / from.data.length;
}

const TILE = 8;

export function differenceWithin({ left, top, right, bottom }: SampleArea, from: Shade, to: Shade): number {
  let total = 0;
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) total += Math.abs(from.data[y * from.width + x] - to.data[y * from.width + x]);
  }
  return total / ((right - left) * (bottom - top));
}

function tileStarts(start: number, end: number): number[] {
  const count = Math.ceil((end - start) / TILE);
  return Array.from({ length: count }, (_, index) => Math.max(start, Math.min(start + index * TILE, end - TILE)));
}

export function sharpestDifference(from: Shade, to: Shade, area: SampleArea = { left: 0, top: 0, right: from.width, bottom: from.height }): number {
  let sharpest = 0;
  for (const top of tileStarts(area.top, area.bottom)) {
    for (const left of tileStarts(area.left, area.right)) {
      const tile = { left, top, right: Math.min(left + TILE, area.right), bottom: Math.min(top + TILE, area.bottom) };
      sharpest = Math.max(sharpest, differenceWithin(tile, from, to));
    }
  }
  return sharpest;
}

export function sampleAreaOf({ x, y, w, h }: PictureRect): SampleArea {
  return {
    left: Math.round(x * SAMPLE_WIDTH),
    top: Math.round(y * SAMPLE_HEIGHT),
    right: Math.round((x + w) * SAMPLE_WIDTH),
    bottom: Math.round((y + h) * SAMPLE_HEIGHT),
  };
}

export function halve({ width, height, data }: Shade): Shade {
  const half: Shade = { width: width >> 1, height: height >> 1, data: new Float32Array((width >> 1) * (height >> 1)) };
  for (let y = 0; y < half.height; y++) {
    for (let x = 0; x < half.width; x++) {
      const at = 2 * (y * width + x);
      half.data[y * half.width + x] = (data[at] + data[at + 1] + data[at + width] + data[at + width + 1]) / 4;
    }
  }
  return half;
}

function pyramidOf(shade: Shade): Shade[] {
  const levels = [shade];
  while (levels.length < LEVELS) levels.push(halve(levels[levels.length - 1]));
  return levels;
}

function readAt({ width, height, data }: Shade, x: number, y: number): number {
  const insideX = Math.min(Math.max(x, 0), width - 1.001);
  const insideY = Math.min(Math.max(y, 0), height - 1.001);
  const left = insideX | 0;
  const top = insideY | 0;
  const across = insideX - left;
  const down = insideY - top;
  const at = top * width + left;
  const upper = data[at] + (data[at + 1] - data[at]) * across;
  const lower = data[at + width] + (data[at + width + 1] - data[at + width]) * across;
  return upper + (lower - upper) * down;
}

interface Grid {
  columns: number;
  rows: number;
  moves: Float32Array;
}

const PATCH_OFFSETS = Array.from({ length: PATCH_RADIUS + 1 }, (_, index) => index * 2 - PATCH_RADIUS);
const PATCH_SIZE = PATCH_OFFSETS.length ** 2;

const emptyGrid = (columns: number, rows: number): Grid => ({ columns, rows, moves: new Float32Array(columns * rows * 2) });

function refineGrid(coarse: Grid | null, { width, height }: Shade): Grid {
  const grid = emptyGrid(width / NODE_SPACING + 1, Math.floor(height / NODE_SPACING) + 1);
  if (!coarse) return grid;
  for (let row = 0; row < grid.rows; row++) {
    for (let column = 0; column < grid.columns; column++) {
      const x = Math.min(column / 2, coarse.columns - 1);
      const y = Math.min(row / 2, coarse.rows - 1);
      const left = Math.min(x | 0, coarse.columns - 2);
      const top = Math.min(y | 0, coarse.rows - 2);
      for (let axis = 0; axis < 2; axis++) {
        const at = (top * coarse.columns + left) * 2 + axis;
        const below = at + coarse.columns * 2;
        const upper = coarse.moves[at] + (coarse.moves[at + 2] - coarse.moves[at]) * (x - left);
        const lower = coarse.moves[below] + (coarse.moves[below + 2] - coarse.moves[below]) * (x - left);
        grid.moves[(row * grid.columns + column) * 2 + axis] = 2 * (upper + (lower - upper) * (y - top));
      }
    }
  }
  return grid;
}

class PatchMatcher {
  private readonly values = new Float32Array(PATCH_SIZE);
  private readonly slopesX = new Float32Array(PATCH_SIZE);
  private readonly slopesY = new Float32Array(PATCH_SIZE);
  private readonly errors = new Float32Array(PATCH_SIZE);
  private x = 0;
  private y = 0;
  private xx = 0;
  private xy = 0;
  private yy = 0;

  constructor(
    private readonly from: Shade,
    private readonly to: Shade,
  ) {}

  get texture(): number {
    const half = (this.xx + this.yy) / 2;
    return half - Math.sqrt(((this.xx - this.yy) / 2) ** 2 + this.xy ** 2);
  }

  focus(x: number, y: number): void {
    this.x = x;
    this.y = y;
    this.xx = this.xy = this.yy = 0;
    let at = 0;
    for (const down of PATCH_OFFSETS) {
      for (const across of PATCH_OFFSETS) {
        const px = x + across;
        const py = y + down;
        const slopeX = (readAt(this.from, px + 1, py) - readAt(this.from, px - 1, py)) / 2;
        const slopeY = (readAt(this.from, px, py + 1) - readAt(this.from, px, py - 1)) / 2;
        this.values[at] = readAt(this.from, px, py);
        this.slopesX[at] = slopeX;
        this.slopesY[at] = slopeY;
        this.xx += slopeX * slopeX;
        this.xy += slopeX * slopeY;
        this.yy += slopeY * slopeY;
        at++;
      }
    }
  }

  errorOf(moveX: number, moveY: number): number {
    let total = 0;
    let at = 0;
    for (const down of PATCH_OFFSETS) {
      for (const across of PATCH_OFFSETS) {
        const error = readAt(this.to, this.x + across + moveX, this.y + down + moveY) - this.values[at];
        this.errors[at++] = error;
        total += Math.abs(error);
      }
    }
    return total / PATCH_SIZE;
  }

  stepFromErrors(): [number, number] {
    let towardsX = 0;
    let towardsY = 0;
    for (let at = 0; at < PATCH_SIZE; at++) {
      towardsX += this.slopesX[at] * this.errors[at];
      towardsY += this.slopesY[at] * this.errors[at];
    }
    const xx = this.xx + STEADINESS;
    const yy = this.yy + STEADINESS;
    const scale = xx * yy - this.xy * this.xy;
    return [(yy * towardsX - this.xy * towardsY) / scale, (xx * towardsY - this.xy * towardsX) / scale];
  }
}

function matchGrid(grid: Grid, from: Shade, to: Shade): void {
  const { columns, rows, moves } = grid;
  const matcher = new PatchMatcher(from, to);
  const trust = new Float32Array(columns * rows);
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const node = row * columns + column;
      matcher.focus(column * NODE_SPACING, row * NODE_SPACING);
      let bestX = 0;
      let bestY = 0;
      let least = matcher.errorOf(0, 0);
      const consider = (x: number, y: number) => {
        const error = matcher.errorOf(x, y);
        if (error >= least) return;
        least = error;
        bestX = x;
        bestY = y;
      };
      const considerNode = (other: number) => consider(moves[other * 2], moves[other * 2 + 1]);
      considerNode(node);
      if (column > 0) considerNode(node - 1);
      if (row > 0) considerNode(node - columns);
      for (let step = 0; step < STEPS_PER_LEVEL && least > 0; step++) {
        matcher.errorOf(bestX, bestY);
        const [stepX, stepY] = matcher.stepFromErrors();
        const before = least;
        consider(bestX - stepX, bestY - stepY);
        if (least === before || Math.hypot(stepX, stepY) < SETTLED_STEP) break;
      }
      moves[node * 2] = bestX;
      moves[node * 2 + 1] = bestY;
      trust[node] = matcher.texture / (1 + least * least) / PATCH_SIZE;
    }
  }
  for (let spread = 0; spread < SPREADS_PER_LEVEL; spread++) spreadTrusted(grid, trust);
}

function spreadTrusted({ columns, rows, moves }: Grid, trust: Float32Array): void {
  const before = moves.slice();
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const node = row * columns + column;
      let weight = 0;
      let x = 0;
      let y = 0;
      for (let down = -1; down <= 1; down++) {
        for (let across = -1; across <= 1; across++) {
          const otherColumn = column + across;
          const otherRow = row + down;
          if (otherColumn < 0 || otherRow < 0 || otherColumn >= columns || otherRow >= rows) continue;
          const other = otherRow * columns + otherColumn;
          const share = (trust[other] + 0.01) * (other === node ? 4 : 1);
          weight += share;
          x += before[other * 2] * share;
          y += before[other * 2 + 1] * share;
        }
      }
      moves[node * 2] = x / weight;
      moves[node * 2 + 1] = y / weight;
    }
  }
}

function pinEdges({ columns, rows, moves }: Grid): void {
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const node = (row * columns + column) * 2;
      if (column === 0 || column === columns - 1) moves[node] = 0;
      if (row === 0 || row === rows - 1) moves[node + 1] = 0;
    }
  }
}

export interface SampleArea {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const WHOLE_SAMPLE: SampleArea = { left: 0, top: 0, right: SAMPLE_WIDTH, bottom: SAMPLE_HEIGHT };

export function leftoverWithin(area: SampleArea, moves: Float32Array, from: Shade, to: Shade): number {
  return leftoverOf({ columns: FLOW_COLUMNS, rows: FLOW_ROWS, moves }, from, to, area);
}

function moveAt({ columns, moves }: Grid, x: number, y: number, axis: number): number {
  const column = Math.min((x / NODE_SPACING) | 0, columns - 2);
  const row = (y / NODE_SPACING) | 0;
  const across = x / NODE_SPACING - column;
  const down = y / NODE_SPACING - row;
  const at = (row * columns + column) * 2 + axis;
  const below = at + columns * 2;
  const upper = moves[at] + (moves[at + 2] - moves[at]) * across;
  return upper + (moves[below] + (moves[below + 2] - moves[below]) * across - upper) * down;
}

function leftoverOf(grid: Grid, from: Shade, to: Shade, { left, top, right, bottom }: SampleArea): number {
  let total = 0;
  let count = 0;
  for (let y = top; y < bottom; y += 2) {
    for (let x = left; x < right; x += 2) {
      const value = from.data[y * from.width + x];
      count++;
      total += Math.abs(readAt(to, x + moveAt(grid, x, y, 0), y + moveAt(grid, x, y, 1)) - value);
    }
  }
  return total / count;
}

export function measureFlow(from: Shade, to: Shade): PoseFlow {
  const fromLevels = pyramidOf(from);
  const toLevels = pyramidOf(to);
  let grid: Grid | null = null;
  for (let level = LEVELS - 1; level >= 0; level--) {
    grid = refineGrid(grid, fromLevels[level]);
    matchGrid(grid, fromLevels[level], toLevels[level]);
  }
  pinEdges(grid!);
  const { moves } = grid!;
  let longestMove = 0;
  for (let node = 0; node < moves.length; node += 2) longestMove = Math.max(longestMove, Math.hypot(moves[node], moves[node + 1]));
  return { moves, longestMove, leftover: leftoverOf(grid!, from, to, WHOLE_SAMPLE) };
}
