// @ts-nocheck
import type { HitArea } from "./clip-manifest";
import type { Placement } from "./cover-geometry";

export type TouchArea = "ribbon" | "hands" | "face" | "head" | "shoes";
export type TouchSpot = TouchArea | "around";

type Rect = Omit<HitArea, "id">;

const TOUCH_ORDER: readonly TouchArea[] = ["ribbon", "hands", "face", "head", "shoes"];

const PLACES_BY_FACE: Readonly<Partial<Record<TouchArea, Rect>>> = {
  head: { x: -0.4, y: -0.72, w: 1.8, h: 1 },
  face: { x: 0, y: 0.28, w: 1, h: 0.76 },
  ribbon: { x: 0.07, y: 1.29, w: 0.9, h: 0.7 },
  hands: { x: -0.11, y: 2.32, w: 1.26, h: 0.51 },
};

function placeByFace(face: Rect, place: Rect | undefined): Rect | undefined {
  if (!place) return undefined;
  return { x: face.x + place.x * face.w, y: face.y + place.y * face.h, w: place.w * face.w, h: place.h * face.h };
}

export function listTouchAreas(hitAreas: readonly HitArea[]): Map<TouchArea, Rect> {
  const given = (id: TouchArea) => hitAreas.find((area) => area.id === id);
  const face = given("face");
  const areas = new Map<TouchArea, Rect>();
  for (const id of TOUCH_ORDER) {
    const hidesBangs = id === "face" && !given("head");
    const rect = (hidesBangs ? undefined : given(id)) ?? (face && placeByFace(face, PLACES_BY_FACE[id]));
    if (rect) areas.set(id, rect);
  }
  return areas;
}

export function findTouchArea(areas: ReadonlyMap<TouchArea, Rect>, x: number, y: number): TouchSpot {
  for (const [id, area] of areas) if (x >= area.x && x <= area.x + area.w && y >= area.y && y <= area.y + area.h) return id;
  return "around";
}

export function toPicture(x: number, y: number, placed: Placement): { x: number; y: number } {
  return { x: (x - placed.left) / placed.width, y: (y - placed.top) / placed.height };
}
