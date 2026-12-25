import type { WorldSummary } from '../contract';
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

export function sameReceivedCard(imported: WorldSummary, bundled: WorldSummary): boolean {
  if (imported.id === bundled.id) return true;
  const left = imported.author?.trim() ?? '';
  const right = bundled.author?.trim() ?? '';
  return left !== '' && left === right && imported.name === bundled.name;
}

export function visibleWorldSummaries(input: {
  imported: readonly WorldSummary[];
  sessionWorldIds: ReadonlySet<string>;
  bundled: readonly RoleplayWorld[];
  builtin: readonly RoleplayWorld[];
}): WorldSummary[] {
  const bundledSummaries = input.bundled.map(summarizeWorld);
  const hiddenImported = new Set<string>();
  const hiddenBundled = new Set<string>();
  for (const card of bundledSummaries) {
    const matches = input.imported.filter(world => sameReceivedCard(world, card));
    if (!matches.length) continue;
    const withProgress = matches.filter(world => input.sessionWorldIds.has(world.id));
    if (withProgress.length) {
      hiddenBundled.add(card.id);
      for (const world of matches) {
        if (!input.sessionWorldIds.has(world.id)) hiddenImported.add(world.id);
      }
    } else {
      for (const world of matches) hiddenImported.add(world.id);
    }
  }
  return [
    ...input.imported.filter(world => !hiddenImported.has(world.id)),
    ...input.builtin.map(summarizeWorld),
    ...bundledSummaries.filter(world => !hiddenBundled.has(world.id)),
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
