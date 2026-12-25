// @ts-nocheck
import { clamp } from "../math";
import type { PictureRect } from "./clip-manifest";

export interface Size {
  width: number;
  height: number;
}

export interface Placement extends Size {
  left: number;
  top: number;
}

const FOCUS_IN_VIEW = { x: 0.5, y: 0.4 };

export function coverPlacement(video: Size, view: Size, focus = { x: 0.5, y: 0.5 }): Placement {
  const scale = Math.max(view.width / video.width, view.height / video.height);
  const width = video.width * scale;
  const height = video.height * scale;
  return {
    width,
    height,
    left: clamp(view.width * FOCUS_IN_VIEW.x - width * focus.x, view.width - width, 0),
    top: clamp(view.height * FOCUS_IN_VIEW.y - height * focus.y, view.height - height, 0),
  };
}

export function moveFaceClear(placed: Placement, view: Size, face: PictureRect, obstacles: readonly Placement[]): Placement {
  const box = projectHitArea(face, placed);
  const covering = obstacles.filter(
    (obstacle) => obstacle.top < box.top + box.height && obstacle.top + obstacle.height > box.top && obstacle.left < box.left,
  );
  const shift = Math.max(0, ...covering.map((obstacle) => obstacle.left + obstacle.width - box.left));
  const room = Math.max(0, Math.min(-placed.left, view.width - box.left - box.width));
  return { ...placed, left: placed.left + Math.min(shift, room) };
}

const HAIR_AROUND_FACE = { sides: 0.4, above: 0.72, below: 0.06 };

export function includeHair({ x, y, w, h }: PictureRect & { id?: string }): PictureRect {
  const left = clamp(x - w * HAIR_AROUND_FACE.sides, 0, 1);
  const top = clamp(y - h * HAIR_AROUND_FACE.above, 0, 1);
  const right = clamp(x + w * (1 + HAIR_AROUND_FACE.sides), 0, 1);
  const bottom = clamp(y + h * (1 + HAIR_AROUND_FACE.below), 0, 1);
  return { x: left, y: top, w: right - left, h: bottom - top };
}

export function projectHitArea({ x, y, w, h }: PictureRect, placed: Placement): Placement {
  return {
    left: placed.left + x * placed.width,
    top: placed.top + y * placed.height,
    width: w * placed.width,
    height: h * placed.height,
  };
}
