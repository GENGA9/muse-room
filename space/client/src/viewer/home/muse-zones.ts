// @ts-nocheck
import type { ClipManifest, PictureRect } from "./clip-manifest";
import { includeHair, type Placement, projectHitArea } from "./cover-geometry";
import { listTouchAreas } from "./touch-areas";
import type { ScreenRect } from "./window-placement";

export interface MuseZones {
  face?: ScreenRect;
  upperBody?: ScreenRect;
  figure?: ScreenRect;
}

const BODY_AREAS = ["head", "ribbon", "hands"] as const;

function around(rects: readonly PictureRect[]): PictureRect {
  const x = Math.min(...rects.map((rect) => rect.x));
  const y = Math.min(...rects.map((rect) => rect.y));
  return {
    x,
    y,
    w: Math.max(...rects.map((rect) => rect.x + rect.w)) - x,
    h: Math.max(...rects.map((rect) => rect.y + rect.h)) - y,
  };
}

export function describesBody({ hitAreas, figure }: ClipManifest): boolean {
  return figure !== undefined || hitAreas.some(({ id }) => BODY_AREAS.some((area) => area === id));
}

export function museZones(manifest: ClipManifest, placed: Placement): MuseZones | null {
  if (!describesBody(manifest)) return null;
  const { hitAreas, figure } = manifest;
  const given = hitAreas.find(({ id }) => id === "face");
  const face = given && includeHair(given);
  const touchAreas = listTouchAreas(hitAreas);
  const body = BODY_AREAS.flatMap((area) => touchAreas.get(area) ?? []);
  const upperBody = face || body.length ? around(face ? [face, ...body] : body) : undefined;
  return {
    ...(face && { face: projectHitArea(face, placed) }),
    ...(upperBody && { upperBody: projectHitArea(upperBody, placed) }),
    ...(figure && { figure: projectHitArea(figure, placed) }),
  };
}
