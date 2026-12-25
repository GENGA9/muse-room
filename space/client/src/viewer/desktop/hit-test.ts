// @ts-nocheck
export interface Point {
  x: number;
  y: number;
}

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface PixelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const SAMPLE_RADIUS = 2;
const OPAQUE_ALPHA = 16;

export function sampleRect(point: Point, box: Box, backing: { width: number; height: number }): PixelRect | null {
  const horizontal = (point.x - box.left) / box.width;
  const vertical = (point.y - box.top) / box.height;
  if (!(horizontal >= 0 && horizontal < 1 && vertical >= 0 && vertical < 1)) return null;
  const column = Math.floor(horizontal * backing.width);
  const row = backing.height - 1 - Math.floor(vertical * backing.height);
  const x = Math.max(0, column - SAMPLE_RADIUS);
  const y = Math.max(0, row - SAMPLE_RADIUS);
  return {
    x,
    y,
    width: Math.min(backing.width, column + SAMPLE_RADIUS + 1) - x,
    height: Math.min(backing.height, row + SAMPLE_RADIUS + 1) - y,
  };
}

export function hasOpaquePixel(rgba: Uint8Array): boolean {
  for (let index = 3; index < rgba.length; index += 4) {
    if (rgba[index] > OPAQUE_ALPHA) return true;
  }
  return false;
}
