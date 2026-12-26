// @ts-nocheck
import type { ClipManifest, PhoneFiles, PictureRect } from "./clip-manifest";
import { type Placement, projectHitArea, type Size } from "./cover-geometry";

const EDGE_SLACK = 0.5;

export function usableCut({ phone, clips }: ClipManifest, hasFile: (file: string) => boolean): PhoneFiles | null {
  if (!phone) return null;
  const files = new Map<string, string>();
  for (const { file, variants, enter, exit } of clips.values()) {
    const pairs = [file, ...variants, enter, exit].filter((name) => name !== undefined).map((name) => [name, phone.files.get(name)] as const);
    if (!pairs.every(([, cut]) => cut !== undefined && hasFile(cut))) continue;
    for (const [name, cut] of pairs) files.set(name, cut!);
  }
  return files.size > 0 ? { area: phone.area, files } : null;
}

export function cutFillsView(area: PictureRect, placed: Placement, view: Size): boolean {
  if (view.width === 0 || view.height === 0) return false;
  const { left, top, width, height } = projectHitArea(area, placed);
  return left <= EDGE_SLACK && top <= EDGE_SLACK && left + width >= view.width - EDGE_SLACK && top + height >= view.height - EDGE_SLACK;
}
