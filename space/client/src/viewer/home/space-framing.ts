import { clamp } from "../math";
import type { PictureRect } from "./clip-manifest";
import type { Placement, Size } from "./cover-geometry";

interface SceneFrame {
  head: PictureRect;
  shoes?: PictureRect;
}

export const SPACE_SCENE_FRAMES: Readonly<Record<string, SceneFrame>> = {
  close: { head: { x: 0.423, y: 0.03, w: 0.167, h: 0.377 } },
  seated: { head: { x: 0.457, y: 0.053, w: 0.066, h: 0.137 }, shoes: { x: 0.552, y: 0.7, w: 0.061, h: 0.068 } },
  prone: { head: { x: 0.351, y: 0.18, w: 0.073, h: 0.157 }, shoes: { x: 0.527, y: 0.15, w: 0.094, h: 0.13 } },
};

const MARGIN = 6;
const TALK_REM = { wide: 7.7, tall: 10.6 };
const TALK_SHARE = 0.22;

export function talkCover(view: Size, rem: number): number {
  return Math.min(view.height * TALK_SHARE, (view.width >= view.height ? TALK_REM.wide : TALK_REM.tall) * rem);
}

export function frameScene(scene: string, placed: Placement, view: Size, rem: number): Placement | null {
  const frame = SPACE_SCENE_FRAMES[scene];
  if (!frame) return null;
  const parts = frame.shoes ? [frame.head, frame.shoes] : [frame.head];
  const left = Math.min(...parts.map(({ x }) => x)) * placed.width;
  const right = Math.max(...parts.map(({ x, w }) => x + w)) * placed.width;
  const top = Math.min(...parts.map(({ y }) => y)) * placed.height;
  const bottom = Math.max(...parts.map(({ y, h }) => y + h)) * placed.height;
  const earliestLeft = MARGIN - left;
  const latestLeft = view.width - MARGIN - right;
  const headLeft = -frame.head.x * placed.width;
  const nextLeft = earliestLeft <= latestLeft ? clamp(placed.left, earliestLeft, latestLeft) : headLeft;
  const earliestTop = MARGIN - top;
  const latestTop = view.height - talkCover(view, rem) - bottom;
  const headTop = MARGIN - frame.head.y * placed.height;
  const nextTop = earliestTop <= latestTop ? clamp(placed.top, earliestTop, latestTop) : headTop;
  return {
    ...placed,
    left: clamp(nextLeft, view.width - placed.width, 0),
    top: clamp(nextTop, view.height - placed.height, 0),
  };
}
