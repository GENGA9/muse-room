// @ts-nocheck
import { clamp } from "../math";
import type { Size } from "./cover-geometry";
import type { MuseZones } from "./muse-zones";
import { DESK_MARGIN } from "./window-layout";

export interface ScreenRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Surroundings {
  menu: readonly ScreenRect[];
  around: readonly ScreenRect[];
}

const COVER_STEP = 0.001;
const UNNOTICED_FIGURE_SHARE = 0.03;

function sharedArea(a: ScreenRect, b: ScreenRect): number {
  const width = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
  const height = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
  return Math.max(0, width) * Math.max(0, height);
}

function coveredShare(spot: ScreenRect, obstacles: readonly ScreenRect[]): number {
  return obstacles.reduce((total, rect) => total + sharedArea(spot, rect) / (rect.width * rect.height || 1), 0);
}

const counted = (share: number): number => Math.ceil(share / COVER_STEP);

const countedOnFigure = (share: number): number => (share < UNNOTICED_FIGURE_SHARE ? 0 : counted(share));

function choices(start: number, length: number, span: number, edges: readonly (readonly [number, number])[]): number[] {
  const last = Math.max(DESK_MARGIN, span - length - DESK_MARGIN);
  const offered = [start, DESK_MARGIN, last, ...edges.flatMap(([from, size]) => [from - length - DESK_MARGIN, from + size + DESK_MARGIN])];
  return [...new Set(offered.map((offset) => clamp(offset, DESK_MARGIN, last)))];
}

function isBefore(costs: readonly number[], best: readonly number[]): boolean {
  const differing = costs.findIndex((cost, tier) => cost !== best[tier]);
  return differing >= 0 && costs[differing] < best[differing];
}

export function clearPlacement(preferred: ScreenRect, desk: Size, zones: MuseZones | null, { menu, around }: Surroundings): ScreenRect {
  if (!zones) return preferred;
  const tier = (rects: readonly (ScreenRect | undefined)[], count = counted) => {
    const present = rects.filter((rect) => rect !== undefined);
    return { rects: present, costOf: (spot: ScreenRect) => count(coveredShare(spot, present)) };
  };
  const muse = [tier([zones.face]), tier([zones.upperBody]), tier([zones.figure], countedOnFigure)];
  if (muse.every(({ costOf }) => costOf(preferred) === 0)) return preferred;
  const tiers = [...muse, tier(menu), tier(around)];
  const obstacles = tiers.flatMap(({ rects }) => rects);
  const lefts = choices(preferred.left, preferred.width, desk.width, obstacles.map(({ left, width }) => [left, width]));
  const tops = choices(preferred.top, preferred.height, desk.height, obstacles.map(({ top, height }) => [top, height]));
  let best = preferred;
  let bestCosts: number[] | null = null;
  for (const left of lefts) {
    for (const top of tops) {
      const spot = { ...preferred, left, top };
      const costs = [
        ...tiers.map(({ costOf }) => costOf(spot)),
        Math.hypot(left - preferred.left, top - preferred.top),
      ];
      if (bestCosts && !isBefore(costs, bestCosts)) continue;
      best = spot;
      bestCosts = costs;
    }
  }
  return best;
}
