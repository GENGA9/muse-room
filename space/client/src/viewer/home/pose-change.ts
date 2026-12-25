// @ts-nocheck
import type { PoseFlow } from "./pose-flow";

const ALIKE_DIFFERENCE = 1.2;
const LOST_LEFTOVER = 5.5;
const LONGEST_TRUSTED_MOVE = 60;
const SHORTEST_GLIDE_MS = 140;
const LONGEST_GLIDE_MS = 280;
const GLIDE_MS_PER_SAMPLE_PIXEL = 10;
const BLEND_MS = 90;
const CUT_MS = 60;
const SHARP_DIFFERENCE = 18;
const STILL_FACE_DIFFERENCE = 0.5;
const SHOE_SHIFT_DIFFERENCE = 2;

export interface PoseChange {
  moveMs: number;
  blendMs: number;
}

export interface PoseProgress {
  moved: number;
  blended: number;
  arrived: boolean;
}

export const looksAlike = (difference: number): boolean => difference < ALIKE_DIFFERENCE;

export interface PictureDifference {
  sharpest: number;
  face: number | null;
}

export function movesOnePartAlone({ sharpest, face }: PictureDifference): boolean {
  return face !== null && face < STILL_FACE_DIFFERENCE && sharpest > SHARP_DIFFERENCE;
}

export const shiftsShoes = (shoes: number | null): boolean => shoes !== null && shoes > SHOE_SHIFT_DIFFERENCE;

export const faceMoves = (face: number | null): boolean => face !== null && face >= STILL_FACE_DIFFERENCE;

export const FACE_ONLY_CHANGE: PoseChange = { moveMs: 0, blendMs: BLEND_MS };

type FlowQuality = Pick<PoseFlow, "longestMove" | "leftover">;

export const isLost = ({ longestMove, leftover }: FlowQuality): boolean =>
  leftover > LOST_LEFTOVER || longestMove > LONGEST_TRUSTED_MOVE;

export function planChange(flow: FlowQuality): PoseChange {
  if (isLost(flow)) return { moveMs: 0, blendMs: CUT_MS };
  const moveMs = Math.min(SHORTEST_GLIDE_MS + flow.longestMove * GLIDE_MS_PER_SAMPLE_PIXEL, LONGEST_GLIDE_MS);
  return { moveMs, blendMs: BLEND_MS };
}

export function ease(elapsedMs: number, wholeMs: number): number {
  const share = wholeMs > 0 ? Math.min(Math.max(elapsedMs / wholeMs, 0), 1) : 1;
  return share * share * (3 - 2 * share);
}

export function progressOf({ moveMs, blendMs }: PoseChange, elapsedMs: number): PoseProgress {
  return {
    moved: ease(elapsedMs, moveMs),
    blended: ease(elapsedMs, blendMs),
    arrived: elapsedMs >= Math.max(moveMs, blendMs),
  };
}
