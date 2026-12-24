import { clamp } from "../math";
import type { Size } from "./cover-geometry";
import { DESK_MARGIN } from "./window-layout";
import type { ScreenRect } from "./window-placement";

const NARROWEST_PREFERRED = 360;
const WIDEST_PREFERRED = 420;
const PREFERRED_REMS = 24;
const NARROWEST = 260;
const SHORTEST = 280;

export const dockWidth = (rem: number): number => clamp(PREFERRED_REMS * rem, NARROWEST_PREFERRED, WIDEST_PREFERRED);

const sharesSpan = (a: number, aLength: number, b: number, bLength: number): boolean => a < b + bLength && b < a + aLength;

export function dockChat(
  desk: Size,
  width: number,
  face: ScreenRect | undefined,
  menu: readonly ScreenRect[],
): ScreenRect {
  const onRight = (rect: ScreenRect) => rect.left + rect.width / 2 > desk.width / 2;
  const right = Math.min(
    desk.width - DESK_MARGIN,
    ...menu.filter(onRight).map((rect) => rect.left - DESK_MARGIN),
  );
  const leftLimit = Math.max(
    DESK_MARGIN,
    ...menu.filter((rect) => !onRight(rect)).map((rect) => rect.left + rect.width + DESK_MARGIN),
  );
  let left = Math.max(leftLimit, right - width);
  let top = DESK_MARGIN;
  const height = desk.height - DESK_MARGIN * 2;
  if (face && sharesSpan(left, right - left, face.left, face.width) && sharesSpan(top, height, face.top, face.height)) {
    const beside = face.left + face.width + DESK_MARGIN;
    if (right - beside >= NARROWEST) left = Math.max(left, beside);
    else top = Math.max(top, Math.min(face.top + face.height + DESK_MARGIN, desk.height - DESK_MARGIN - SHORTEST));
  }
  return { left, top, width: Math.max(0, right - left), height: Math.max(0, desk.height - DESK_MARGIN - top) };
}
