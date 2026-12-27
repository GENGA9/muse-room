// @ts-nocheck
import type { Size } from "./cover-geometry";
import type { MuseZones } from "./muse-zones";
import { DESK_MARGIN } from "./window-layout";
import type { ScreenRect } from "./window-placement";

const NARROWEST_PREFERRED = 360;
const PREFERRED_REMS = 24;
const NARROWEST = 260;
const SHORTEST = 280;

const ROLEPLAY_MIN_PREFERRED = 420;
const ROLEPLAY_PREFERRED_REMS = 40;
const ROLEPLAY_COMFORTABLE_REMS = 32;
const ROLEPLAY_NARROWEST = 300;
const ROLEPLAY_SHORTEST = 280;
const ROLEPLAY_WIDE = 1200;
const ROLEPLAY_WIDE_REMS = 57;
const ROLEPLAY_WIDE_FROM = 900;

export const dockWidth = (rem: number): number => Math.max(NARROWEST_PREFERRED, PREFERRED_REMS * rem);

export const roleplayDockWidth = (rem: number): number => Math.max(ROLEPLAY_MIN_PREFERRED, ROLEPLAY_PREFERRED_REMS * rem);

export const roleplayWideWidth = (rem: number): number => Math.max(ROLEPLAY_WIDE, ROLEPLAY_WIDE_REMS * rem);

const sharesSpan = (a: number, aLength: number, b: number, bLength: number): boolean => a < b + bLength && b < a + aLength;

function horizontalBounds(desk: Size, menu: readonly ScreenRect[]): { leftLimit: number; right: number } {
  const onRight = (rect: ScreenRect) => rect.left + rect.width / 2 > desk.width / 2;
  const right = Math.min(
    desk.width - DESK_MARGIN,
    ...menu.filter(onRight).map((rect) => rect.left - DESK_MARGIN),
  );
  const leftLimit = Math.max(
    DESK_MARGIN,
    ...menu.filter((rect) => !onRight(rect)).map((rect) => rect.left + rect.width + DESK_MARGIN),
  );
  return { leftLimit, right };
}

export function dockChat(
  desk: Size,
  width: number,
  face: ScreenRect | undefined,
  menu: readonly ScreenRect[],
  body?: ScreenRect,
): ScreenRect {
  const { leftLimit, right } = horizontalBounds(desk, menu);
  let left = Math.max(leftLimit, right - width);
  let top = DESK_MARGIN;
  const height = desk.height - DESK_MARGIN * 2;
  if (body && sharesSpan(left, right - left, body.left, body.width) && sharesSpan(top, height, body.top, body.height)) {
    const besideBody = body.left + body.width + DESK_MARGIN;
    if (right - besideBody >= NARROWEST) left = Math.max(left, besideBody);
  }
  if (face && sharesSpan(left, right - left, face.left, face.width) && sharesSpan(top, height, face.top, face.height)) {
    const beside = face.left + face.width + DESK_MARGIN;
    if (right - beside >= NARROWEST) left = Math.max(left, beside);
    else top = Math.max(top, Math.min(face.top + face.height + DESK_MARGIN, desk.height - DESK_MARGIN - SHORTEST));
  }
  return { left, top, width: Math.max(0, right - left), height: Math.max(0, desk.height - DESK_MARGIN - top) };
}

export function dockRoleplay(
  desk: Size,
  rem: number,
  zones: MuseZones | null | undefined,
  menu: readonly ScreenRect[],
): ScreenRect {
  const { leftLimit, right } = horizontalBounds(desk, menu);
  const width = roleplayDockWidth(rem);
  let left = Math.max(leftLimit, right - width);
  let top = DESK_MARGIN;
  const height = desk.height - DESK_MARGIN * 2;
  const comfortable = Math.max(ROLEPLAY_NARROWEST, ROLEPLAY_COMFORTABLE_REMS * rem);

  const figure = zones?.figure;
  if (figure && sharesSpan(left, right - left, figure.left, figure.width) && sharesSpan(top, height, figure.top, figure.height)) {
    const besideFigure = figure.left + figure.width + DESK_MARGIN;
    if (right - besideFigure >= comfortable) left = Math.max(left, besideFigure);
  }

  const upperBody = zones?.upperBody;
  if (upperBody && sharesSpan(left, right - left, upperBody.left, upperBody.width) && sharesSpan(top, height, upperBody.top, upperBody.height)) {
    const besideBody = upperBody.left + upperBody.width + DESK_MARGIN;
    if (right - besideBody >= ROLEPLAY_NARROWEST) left = Math.max(left, besideBody);
  }

  const face = zones?.face;
  if (face && sharesSpan(left, right - left, face.left, face.width) && sharesSpan(top, height, face.top, face.height)) {
    const besideRight = face.left + face.width + DESK_MARGIN;
    const besideLeft = face.left - DESK_MARGIN;
    if (right - besideRight >= ROLEPLAY_NARROWEST) {
      left = Math.max(left, besideRight);
    } else if (besideLeft - leftLimit >= ROLEPLAY_NARROWEST) {
      const leftEdge = Math.max(leftLimit, besideLeft - width);
      return {
        left: leftEdge,
        top,
        width: Math.max(0, besideLeft - leftEdge),
        height: Math.max(0, desk.height - DESK_MARGIN - top),
      };
    } else {
      top = Math.max(top, Math.min(face.top + face.height + DESK_MARGIN, desk.height - DESK_MARGIN - ROLEPLAY_SHORTEST));
    }
  }

  return { left, top, width: Math.max(0, right - left), height: Math.max(0, desk.height - DESK_MARGIN - top) };
}

export function placeRoleplay(
  desk: Size,
  rem: number,
  zones: MuseZones | null | undefined,
  menu: readonly ScreenRect[],
): ScreenRect {
  const { leftLimit, right } = horizontalBounds(desk, menu);
  const room = right - leftLimit;
  if (room < ROLEPLAY_WIDE_FROM) return dockRoleplay(desk, rem, zones, menu);
  const width = Math.min(roleplayWideWidth(rem), room);
  return { left: right - width, top: DESK_MARGIN, width, height: Math.max(0, desk.height - DESK_MARGIN * 2) };
}
