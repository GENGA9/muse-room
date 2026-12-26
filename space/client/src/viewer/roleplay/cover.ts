// @ts-nocheck
import type { RoleplayArt } from "./art";
import type { WorldCoverArt, WorldSummary } from "./contract";
import { isSafeCoverUrl } from "./security";

export type { WorldCoverArt };

export type ResolvedCover =
  | { kind: "image"; src: string }
  | { kind: "composite"; background: string; portrait: string }
  | { kind: "background"; background: string }
  | { kind: "portrait"; portrait: string }
  | { kind: "empty"; title: string };

export const BUILTIN_WORLD_COVERS: Readonly<Record<string, WorldCoverArt>> = {
  "rainy-manor": { background: "manor-tearoom", portrait: "muse-maid-normal" },
  "fog-harbor": { background: "harbor-pier", portrait: "harbor-muse-normal" },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cleanId(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function extractCardCoverArt(raw: unknown): WorldCoverArt | null {
  if (!isRecord(raw) || !isRecord(raw["presentation"])) return null;
  const presentation = raw["presentation"];
  let background: string | null = null;
  const rawLocations = presentation["locations"];
  if (isRecord(rawLocations) && Array.isArray(rawLocations["items"])) {
    const items = rawLocations["items"].filter(isRecord);
    const defaultId = cleanId(rawLocations["defaultLocation"]);
    const picked = (defaultId ? items.find((item) => item["id"] === defaultId) : undefined) ?? items[0];
    background = cleanId(picked?.["background"]);
  }
  let portrait: string | null = null;
  if (Array.isArray(presentation["characters"])) {
    for (const item of presentation["characters"]) {
      if (!isRecord(item)) continue;
      const direct = cleanId(item["portrait"]);
      if (direct) {
        portrait = direct;
        break;
      }
      if (isRecord(item["expressions"])) {
        const normal = cleanId(item["expressions"]["normal"]);
        if (normal) {
          portrait = normal;
          break;
        }
      }
    }
  }
  return background || portrait ? { background, portrait } : null;
}

function hintOf(world: WorldSummary, extra?: WorldCoverArt | null): WorldCoverArt | null {
  const inlineBg = cleanId(world.coverArt?.background);
  const inlinePortrait = cleanId(world.coverArt?.portrait);
  if (inlineBg || inlinePortrait) return { background: inlineBg, portrait: inlinePortrait };
  if (extra && (extra.background || extra.portrait)) return extra;
  return Object.hasOwn(BUILTIN_WORLD_COVERS, world.id) ? BUILTIN_WORLD_COVERS[world.id]! : null;
}

export function resolveWorldCover(
  world: WorldSummary,
  art: RoleplayArt,
  extra?: WorldCoverArt | null,
): ResolvedCover {
  if (isSafeCoverUrl(world.cover)) {
    return { kind: "image", src: world.cover! };
  }
  const hint = hintOf(world, extra);
  const background = art.background(hint?.background);
  const portrait = art.portrait(hint?.portrait);
  if (background && portrait) return { kind: "composite", background, portrait };
  if (background) return { kind: "background", background };
  if (portrait) return { kind: "portrait", portrait };
  return { kind: "empty", title: world.name.trim() || "이야기" };
}
