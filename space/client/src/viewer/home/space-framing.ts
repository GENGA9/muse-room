// @ts-nocheck
import { clamp } from "../math";
import type { PictureRect } from "./clip-manifest";
import { includeHair, type Placement, type Size } from "./cover-geometry";
import { figureAround } from "./maid-set";
import { isPhoneViewport } from "./phone-screen";

interface HorizontalSpan {
  x: number;
  w: number;
}

interface PhoneFrame {
  figure: HorizontalSpan;
  greeting?: HorizontalSpan;
  overflow?: "centre" | "keep-start";
}

interface SceneFrame {
  head: PictureRect;
  shoes?: PictureRect;
  faceInTallView?: PictureRect;
  phone?: PhoneFrame;
}

export const SPACE_SCENE_FRAMES: Readonly<Record<string, SceneFrame>> = {
  close: { head: { x: 0.423, y: 0.03, w: 0.167, h: 0.377 } },
  seated: {
    head: { x: 0.457, y: 0.053, w: 0.066, h: 0.137 },
    shoes: { x: 0.552, y: 0.7, w: 0.061, h: 0.068 },
    phone: { figure: { x: 0.332, w: 0.281 }, greeting: { x: 0.336, w: 0.375 } },
  },
  prone: {
    head: { x: 0.302, y: 0.228, w: 0.079, h: 0.171 },
    shoes: { x: 0.537, y: 0.152, w: 0.102, h: 0.151 },
    faceInTallView: { x: 0.302, y: 0.228, w: 0.089, h: 0.181 },
    phone: { figure: { x: 0.302, w: 0.3375 }, overflow: "keep-start" },
  },
};

const MARGIN = 6;
export const TALL_VIEW_FACE_MARGIN_SHARE = 0.05;
const TALK_REM = { wide: 7.7, tall: 10.6 };
const TALK_SHARE = 0.22;
export const PHONE_FACE_DRIFT_SHARE = 0.08;

export function talkCover(view: Size, rem: number): number {
  return Math.min(view.height * TALK_SHARE, (view.width >= view.height ? TALK_REM.wide : TALK_REM.tall) * rem);
}

function framePhoneScene({ figure, greeting, overflow }: PhoneFrame, placed: Placement, view: Size): Placement {
  const centredOn = ({ x, w }: HorizontalSpan) => view.width / 2 - (x + w / 2) * placed.width;
  const drift = view.width * PHONE_FACE_DRIFT_SHARE;
  const leaning = greeting ? clamp(centredOn(greeting), placed.left - drift, placed.left + drift) : placed.left;
  const earliest = MARGIN - figure.x * placed.width;
  const latest = view.width - MARGIN - (figure.x + figure.w) * placed.width;
  const overflowing = overflow === "keep-start" ? earliest : centredOn(figure);
  const left = earliest <= latest ? clamp(leaning, earliest, latest) : overflowing;
  return { ...placed, left: clamp(left, view.width - placed.width, 0) };
}

export function frameScene(scene: string, placed: Placement, view: Size, rem: number, phone = isPhoneViewport()): Placement | null {
  const frame = SPACE_SCENE_FRAMES[scene];
  return frame ? placeFrame(frame, placed, view, rem, phone) : null;
}

export function frameMaid(face: PictureRect, placed: Placement, view: Size, rem: number, phone = isPhoneViewport()): Placement {
  const { x, w } = figureAround(face);
  return placeFrame({ head: includeHair(face), phone: { figure: { x, w } } }, placed, view, rem, phone);
}

function placeFrame(frame: SceneFrame, placed: Placement, view: Size, rem: number, phone: boolean): Placement {
  if (phone && frame.phone) return framePhoneScene(frame.phone, placed, view);
  const tallFace = view.height > view.width ? frame.faceInTallView : undefined;
  const head = tallFace ?? frame.head;
  const sideMargin = tallFace ? view.width * TALL_VIEW_FACE_MARGIN_SHARE : MARGIN;
  const parts = frame.shoes ? [head, frame.shoes] : [head];
  const left = Math.min(...parts.map(({ x }) => x)) * placed.width;
  const right = Math.max(...parts.map(({ x, w }) => x + w)) * placed.width;
  const top = Math.min(...parts.map(({ y }) => y)) * placed.height;
  const bottom = Math.max(...parts.map(({ y, h }) => y + h)) * placed.height;
  const earliestLeft = sideMargin - left;
  const latestLeft = view.width - MARGIN - right;
  const headLeft = tallFace ? earliestLeft : -head.x * placed.width;
  const nextLeft = earliestLeft <= latestLeft ? clamp(placed.left, earliestLeft, latestLeft) : headLeft;
  const earliestTop = MARGIN - top;
  const latestTop = view.height - talkCover(view, rem) - bottom;
  const headTop = MARGIN - head.y * placed.height;
  const nextTop = earliestTop <= latestTop ? clamp(placed.top, earliestTop, latestTop) : headTop;
  return {
    ...placed,
    left: clamp(nextLeft, view.width - placed.width, 0),
    top: clamp(nextTop, view.height - placed.height, 0),
  };
}
