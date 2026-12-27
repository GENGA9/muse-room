// @ts-nocheck
import { createElement } from "../../desktop/dom";
import type { MapMarker, MapPanel } from "../contract";

const SVG_NS = "http://www.w3.org/2000/svg";
const COAST = "M62 122C66 78 92 46 136 34C176 12 246 18 274 58C298 94 292 150 262 190C238 226 204 252 160 250C108 244 58 190 62 122Z";
const STREAM = "M118 84C128 104 116 118 122 134C128 150 114 166 118 182";
const RINGS = [24, 48, 72, 96, 120];
const TREE_COUNT = 70;
const MAP_LEFT = 48;
const MAP_RIGHT = 320;
const MARKER_LABEL_MAX = 8;
const MARKER_LETTER = 8.4;
const GOLDEN_ANGLE = 2.39996;

interface Spot {
  x: number;
  y: number;
  shape?: string;
  labelBelow?: number;
}

const SPOTS: Readonly<Record<string, Spot>> = {
  "island-cliff": { x: 196, y: 36 },
  "island-cave": { x: 150, y: 58 },
  "island-archery": { x: 252, y: 92 },
  "island-school": { x: 214, y: 100, shape: "M203 92h22v9h-8v8h-7v-8h-7z", labelBelow: 18 },
  "island-dormitory": { x: 245, y: 124, shape: "M237 118h17v5h-17zM237 125h17v5h-17z", labelBelow: 15 },
  "island-store": { x: 262, y: 150, shape: "M257 146h11v7h-11z", labelBelow: 13 },
  "island-stream": { x: 108, y: 126 },
  "island-forest": { x: 146, y: 142, labelBelow: 20 },
  "island-cabin": { x: 92, y: 168, shape: "M86 164h12v8h-12z", labelBelow: 14 },
  "island-harbor": { x: 200, y: 222, shape: "M190 220h20v5h-20z", labelBelow: 15 },
};

const INSIDE: Readonly<Record<string, string>> = {
  "island-classroom": "island-school",
  "island-infirmary": "island-school",
  "island-science-prep": "island-school",
};

const MARKER_SHAPES: Readonly<Record<MapMarker["kind"], string>> = {
  supply: "M0-5L5 0L0 5L-5 0Z",
  danger: "M0-5.5L5.5 4.5H-5.5Z",
  note: "M-4-4H4V4H-4Z",
};

export interface PlacedMarker {
  marker: MapMarker;
  number: number;
  spotId: string | null;
}

export function spotIdOf(placeId: string | null): string | null {
  if (placeId === null) return null;
  const spotId = Object.hasOwn(INSIDE, placeId) ? INSIDE[placeId]! : placeId;
  return Object.hasOwn(SPOTS, spotId) ? spotId : null;
}

export function placeMarkers(markers: readonly MapMarker[]): PlacedMarker[] {
  return markers.map((marker, index) => ({ marker, number: index + 1, spotId: spotIdOf(marker.placeId) }));
}

export function sortPlaces(map: MapPanel): { inside: { name: string; within: string }[]; offMap: string[] } {
  const nameOf = (id: string) => map.places.find((place) => place.id === id)?.name ?? null;
  const inside: { name: string; within: string }[] = [];
  const offMap: string[] = [];
  for (const { id, name } of map.places) {
    if (Object.hasOwn(SPOTS, id)) continue;
    const within = Object.hasOwn(INSIDE, id) ? nameOf(INSIDE[id]!) : null;
    if (within) inside.push({ name, within });
    else offMap.push(name);
  }
  return { inside, offMap };
}

function shape(tag: string, attributes: Record<string, string | number>): SVGElement {
  const element = document.createElementNS(SVG_NS, tag) as SVGElement;
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
  return element;
}

function label(words: string, x: number, y: number, className: string): SVGElement {
  const element = shape("text", { x, y, class: className });
  element.textContent = words;
  return element;
}

function markerLabel(words: string, x: number, y: number): SVGElement {
  const letters = Array.from(words);
  const shown = letters.length > MARKER_LABEL_MAX ? `${letters.slice(0, MARKER_LABEL_MAX - 1).join("")}…` : words;
  const half = (Math.min(letters.length, MARKER_LABEL_MAX) * MARKER_LETTER) / 2;
  return label(shown, Math.min(MAP_RIGHT - half, Math.max(MAP_LEFT + half, x)), y, "tm-label tm-marker-label");
}

function trees(): string {
  return Array.from({ length: TREE_COUNT }, (_, index) => {
    const angle = index * GOLDEN_ANGLE;
    const reach = 6 + Math.sqrt(index) * 7.6;
    return `M${(136 + Math.cos(angle) * reach * 1.02).toFixed(1)} ${(142.5 + Math.sin(angle) * reach).toFixed(1)}l2.6 5h-5.2z`;
  }).join("");
}

let drawnMaps = 0;

export function drawIslandMap(map: MapPanel, numbered: boolean, onPick?: (placeId: string) => void): HTMLElement {
  const frame = createElement("div", { className: "tm-map" });
  const svg = shape("svg", { viewBox: "48 0 272 262", role: "img", "aria-label": `섬 지도. ${map.current ? `지금 ${map.current.name}` : "지금 있는 곳을 알 수 없음"}` });
  const clipId = `tm-coast-${(drawnMaps += 1)}`;
  const clip = shape("clipPath", { id: clipId });
  clip.append(shape("path", { d: COAST }));
  const ground = shape("g", { "clip-path": `url(#${clipId})` });
  ground.append(
    ...RINGS.map((radius) => shape("ellipse", { cx: 176, cy: 136, rx: radius * 1.1, ry: radius, class: "tm-ring" })),
    shape("path", { d: trees(), class: "tm-trees" }),
    shape("path", { d: STREAM, class: "tm-stream" }),
  );
  svg.append(clip, shape("path", { d: COAST, class: "tm-land" }), ground);

  const currentSpot = spotIdOf(map.current?.id ?? null);
  for (const { id, name } of map.places) {
    if (!Object.hasOwn(SPOTS, id)) continue;
    const spot = SPOTS[id]!;
    if (spot.shape) svg.append(shape("path", { d: spot.shape, class: "tm-building" }));
    const here = id === currentSpot;
    svg.append(label(name, spot.x, spot.y + (spot.labelBelow ?? (here ? 20 : 3)), here ? "tm-label tm-label-here" : "tm-label"));
  }
  if (currentSpot) {
    const { x, y } = SPOTS[currentSpot]!;
    svg.append(shape("circle", { cx: x, cy: y, r: 10, class: "tm-here-ring" }), shape("circle", { cx: x, cy: y, r: 3.6, class: "tm-here" }));
  }

  const usedAt = new Map<string, number>();
  for (const { marker, number, spotId } of placeMarkers(map.markers)) {
    if (!spotId) continue;
    const order = usedAt.get(spotId) ?? 0;
    usedAt.set(spotId, order + 1);
    const { x, y } = SPOTS[spotId]!;
    const left = x + 17 + (order % 4) * 13;
    const top = y - 11 - Math.floor(order / 4) * 13;
    const mark = shape("g", { class: "tm-marker", "data-kind": marker.kind, transform: `translate(${left} ${top})` });
    mark.append(shape("path", { d: MARKER_SHAPES[marker.kind] }));
    if (numbered) mark.append(label(String(number), 0, 2.6, "tm-marker-number"));
    svg.append(mark);
    if (marker.mine && marker.label && order === 0) svg.append(markerLabel(marker.label, left, top - 8));
  }
  if (onPick) {
    for (const { id, name } of map.places) {
      if (!Object.hasOwn(SPOTS, id)) continue;
      const { x, y } = SPOTS[id]!;
      const spot = shape("circle", { cx: x, cy: y, r: 13, class: "tm-pick" });
      const title = shape("title", {});
      title.textContent = `${name}에 표시 추가`;
      spot.append(title);
      spot.addEventListener("click", () => onPick(id));
      svg.append(spot);
    }
  }
  const compass = shape("g", { class: "tm-compass", transform: "translate(306 30)" });
  compass.append(shape("path", { d: "M0 14V-6M-4-1L0-7 4-1" }), label("N", 0, -12, "tm-label"));
  svg.append(compass);
  frame.append(svg);
  return frame;
}
