import type { WorldSummary } from '../contract';
import { coverArtOf } from './presentation';
import { summarizeWorld, type RoleplayWorld } from './world';

export function preferredStartWorld<T>(input: {
  builtin: T | null;
  bundled: T | null;
  saved: T | null;
  hasSession: boolean;
}): T | null {
  if (input.builtin) return input.builtin;
  if (input.bundled && input.saved) return input.hasSession ? input.saved : input.bundled;
  return input.bundled ?? input.saved ?? null;
}

type CardIdentity = Pick<WorldSummary, 'id' | 'author' | 'name'>;

export function sameReceivedCard(imported: CardIdentity, bundled: CardIdentity): boolean {
  if (imported.id === bundled.id) return true;
  const left = imported.author?.trim() ?? '';
  const right = bundled.author?.trim() ?? '';
  return left !== '' && left === right && imported.name === bundled.name;
}

export function latestCard(card: CardIdentity, worlds: readonly RoleplayWorld[]): RoleplayWorld | undefined {
  const exact = worlds.find(world => world.definition.id === card.id);
  if (exact) return exact;
  const matches = worlds.filter(world => sameReceivedCard(card, world.definition));
  return matches.length === 1 ? matches[0] : undefined;
}

export function withLatestCover(summary: WorldSummary, latest: RoleplayWorld): WorldSummary {
  try {
    const coverArt = coverArtOf(latest.presentation);
    if (!latest.cover && !coverArt) return summary;
    const { coverArt: oldArt, ...rest } = summary;
    return { ...rest, cover: latest.cover, ...(coverArt ? { coverArt } : {}) };
  } catch {
    return summary;
  }
}

export function visibleWorldSummaries(input: {
  imported: readonly WorldSummary[];
  sessionWorldIds: ReadonlySet<string>;
  bundled: readonly RoleplayWorld[];
  builtin: readonly RoleplayWorld[];
}): WorldSummary[] {
  const current = new Map<string, RoleplayWorld>();
  for (const world of [...input.builtin, ...input.bundled]) {
    if (!current.has(world.definition.id)) current.set(world.definition.id, world);
  }
  const worlds = [...current.values()];
  const matches = input.imported.map(summary => ({ summary, latest: latestCard(summary, worlds) }));
  const played = new Map<RoleplayWorld, WorldSummary>();
  for (const { summary, latest } of matches) {
    if (latest && input.sessionWorldIds.has(summary.id)) {
      const prior = played.get(latest);
      if (!prior || summary.id === latest.definition.id) played.set(latest, summary);
    }
  }
  return [
    ...matches.flatMap(({ summary, latest }) => {
      if (!latest) return [summary];
      return played.get(latest) === summary ? [withLatestCover(summary, latest)] : [];
    }),
    ...worlds.filter(world => !played.has(world)).map(summarizeWorld),
  ];
}

function isPackedWorld(value: unknown): value is RoleplayWorld {
  if (typeof value !== 'object' || value === null) return false;
  const world = value as { definition?: { id?: unknown }; openings?: unknown };
  return typeof world.definition?.id === 'string' && Array.isArray(world.openings);
}

export function worldsFromCardPack(pack: string): RoleplayWorld[] {
  if (!pack) return [];
  try {
    const binary = atob(pack);
    const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
    const parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown;
    return Array.isArray(parsed) ? parsed.filter(isPackedWorld) : [];
  } catch {
    return [];
  }
}
