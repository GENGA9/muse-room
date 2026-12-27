import type { SessionLocation, StartForm, WorldSummary } from '../contract';
import type { EngineValue } from '../vendor/yumina-engine/engine.js';
import { contentFingerprint, pictureFingerprint, type CardHistory } from './fingerprint';
import { fitLayout, type PanelLayout } from './layout';
import {
  coverArtOf, fillMissingPortraits, mergePortraitCharacters, resolveFilledSessionLocation, resolveLatestSessionLocation,
} from './presentation';
import type { WorldPresentation } from './presentation';
import { fitPlay, type PlayDeclaration } from './play';
import { parseStartForm, publicStartForm, type StartFormDeclaration, type StartLook } from './start-form';
import { summarizeWorld, validValue, type RoleplayWorld } from './world';

const SHIPPED_PREFIX = 'shipped:';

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

function claimsSameCard(card: CardIdentity, shipped: CardIdentity): boolean {
  if (card.id === shipped.id) return true;
  const left = card.author?.trim() ?? '';
  const right = shipped.author?.trim() ?? '';
  return left !== '' && left === right && card.name === shipped.name;
}

export function namesakeOf(card: CardIdentity, shipped: readonly RoleplayWorld[]): RoleplayWorld | undefined {
  const exact = shipped.find(world => world.definition.id === card.id);
  if (exact) return exact;
  const matches = shipped.filter(world => claimsSameCard(card, world.definition));
  return matches.length === 1 ? matches[0] : undefined;
}

export interface ShippedMatch {
  shipped: RoleplayWorld;
  sameContent: boolean;
  shippedPictures: boolean;
}

export function matchShipped(
  card: RoleplayWorld,
  worlds: readonly RoleplayWorld[],
  history: CardHistory = {},
): ShippedMatch | undefined {
  const shipped = namesakeOf(card.definition, worlds);
  if (!shipped) return undefined;
  const versions = history[shipped.definition.id] ?? [];
  const content = contentFingerprint(card);
  const sameContent = content === contentFingerprint(shipped) || versions.some(([known]) => known === content);
  const pictures = pictureFingerprint(card.presentation);
  const shippedPictures = sameContent && (!card.presentation || pictures === pictureFingerprint(shipped.presentation) ||
    versions.some(([, known]) => known === pictures));
  return { shipped, sameContent, shippedPictures };
}

export interface PanelScreen {
  layout: PanelLayout;
  labels: WorldPresentation;
  play?: PlayDeclaration;
}

export interface LatestPictures {
  screen: PanelScreen | undefined;
  characters: WorldPresentation | undefined;
  locationAt(
    variables: Record<string, EngineValue>,
    savedLocation: string | null | undefined,
    greetingId: string,
  ): SessionLocation | null | undefined;
  covered(summary: WorldSummary): WorldSummary;
}

export function ownScreen({ definition, presentation }: RoleplayWorld): PanelScreen | undefined {
  const layout = presentation?.layout && fitLayout(presentation.layout, definition, presentation);
  return layout && withPlay({ layout, labels: presentation }, presentation.play, definition);
}

function withPlay(screen: PanelScreen, declared: PlayDeclaration | undefined, definition: RoleplayWorld['definition']): PanelScreen {
  const { play: _play, ...shown } = screen;
  const play = declared && fitPlay(declared, definition, screen.layout);
  return play ? { ...shown, play } : shown;
}

function latestScreen(card: RoleplayWorld, { shipped, sameContent, shippedPictures }: ShippedMatch): PanelScreen | undefined {
  const own = ownScreen(card);
  const latest = shipped.presentation;
  if (!sameContent || !latest) return own;
  if (!latest.layout || (own && !shippedPictures)) return own && withPlay(own, latest.play ?? card.presentation?.play, card.definition);
  const locations = latest.locations ?? card.presentation?.locations;
  const labels: WorldPresentation = {
    ...(locations ? { locations } : {}),
    stats: { ...latest.stats, ...card.presentation?.stats },
  };
  const layout = fitLayout(latest.layout, card.definition, labels);
  return layout ? withPlay({ layout, labels }, latest.play ?? card.presentation?.play, card.definition) : own;
}

interface StartScreen {
  form: StartFormDeclaration;
  look: StartLook | undefined;
}

export function startFormOf(
  card: RoleplayWorld,
  worlds: readonly RoleplayWorld[],
  history: CardHistory = {},
): StartFormDeclaration | undefined {
  return startScreenOf(card, worlds, history)?.form;
}

function startScreenOf(card: RoleplayWorld, worlds: readonly RoleplayWorld[], history: CardHistory = {}): StartScreen | undefined {
  const own = card.presentation?.start && { form: card.presentation.start, look: card.presentation.startLook };
  const match = matchShipped(card, worlds, history);
  const latest = match?.sameContent ? match.shipped.presentation : undefined;
  if (!latest?.start || (own && !match?.shippedPictures)) return own;
  const form = parseStartForm(latest.start, card.definition, validValue);
  return form ? { form, look: latest.startLook } : own;
}

function withStartForm(summary: WorldSummary, start: StartScreen | undefined): WorldSummary {
  if (!start) return summary;
  const startForm: StartForm = publicStartForm(start.form, start.look);
  return { ...summary, startForm };
}

export function latestPictures(
  card: RoleplayWorld,
  worlds: readonly RoleplayWorld[],
  history: CardHistory = {},
): LatestPictures | undefined {
  const match = matchShipped(card, worlds, history);
  if (!match) return undefined;
  const { shipped, sameContent, shippedPictures } = match;
  const sameId = card.definition.id === shipped.definition.id;
  const replaces = shippedPictures || (sameId && !history[shipped.definition.id]);
  const saved = card.presentation;
  const latest = shipped.presentation;
  const locate = replaces ? resolveLatestSessionLocation : resolveFilledSessionLocation;
  return {
    screen: latestScreen(card, match),
    characters: replaces ? mergePortraitCharacters(saved, latest) : fillMissingPortraits(saved, latest, sameContent),
    locationAt: (variables, savedLocation, greetingId) => locate(saved, latest, variables, savedLocation, greetingId),
    covered: summary => withShippedCover(summary, shipped, { ownCover: !(replaces && sameId), ownArt: !replaces }),
  };
}

function withShippedCover(
  summary: WorldSummary,
  shipped: RoleplayWorld,
  { ownCover, ownArt }: { ownCover: boolean; ownArt: boolean },
): WorldSummary {
  try {
    const shippedArt = coverArtOf(shipped.presentation);
    if (!shipped.cover && !shippedArt) return summary;
    const { coverArt: savedArt, ...rest } = summary;
    const keptArt = ownArt ? savedArt : undefined;
    const coverArt = keptArt ?? shippedArt;
    const cover = (ownCover ? summary.cover : null) ?? (keptArt ? null : shipped.cover);
    return { ...rest, cover, ...(coverArt ? { coverArt } : {}) };
  } catch {
    return summary;
  }
}

export interface ImportedCard {
  summary: WorldSummary;
  world: RoleplayWorld | null;
}

export function shippedStartId(worldId: string): string | null {
  return worldId.startsWith(SHIPPED_PREFIX) ? worldId.slice(SHIPPED_PREFIX.length) : null;
}

export function hasOwnPictures(match: ShippedMatch, world: RoleplayWorld): boolean {
  return !match.shippedPictures && Boolean(coverArtOf(world.presentation) || world.presentation?.stats);
}

interface MergedCard {
  summary: WorldSummary;
  priority: number;
}

export function visibleWorldSummaries(input: {
  imported: readonly ImportedCard[];
  sessionWorldIds: ReadonlySet<string>;
  bundled: readonly RoleplayWorld[];
  builtin: readonly RoleplayWorld[];
  history?: CardHistory;
}): WorldSummary[] {
  const current = new Map<string, RoleplayWorld>();
  for (const world of [...input.builtin, ...input.bundled]) {
    if (!current.has(world.definition.id)) current.set(world.definition.id, world);
  }
  const worlds = [...current.values()];
  const merged = new Map<RoleplayWorld, Map<string, MergedCard>>();
  const separate = new Set<WorldSummary>();
  const distinct = new Set<WorldSummary>();
  for (const { summary, world } of input.imported) {
    const match = world ? matchShipped(world, worlds, input.history) : undefined;
    if (!world || !match?.sameContent) {
      separate.add(summary);
      distinct.add(summary);
      continue;
    }
    const played = input.sessionWorldIds.has(summary.id);
    const own = hasOwnPictures(match, world);
    if (own) distinct.add(summary);
    if (!played && !own) continue;
    const tiles = merged.get(match.shipped) ?? new Map<string, MergedCard>();
    const pictures = own ? pictureFingerprint(world.presentation) : '';
    const priority = (played ? 2 : 0) + (summary.id === match.shipped.definition.id ? 1 : 0);
    if (priority > (tiles.get(pictures)?.priority ?? -1)) tiles.set(pictures, { summary, priority });
    merged.set(match.shipped, tiles);
  }
  const kept = new Set([...merged.values()].flatMap(tiles => [...tiles.values()].map(({ summary }) => summary)));
  const shown = input.imported.filter(({ summary }) => separate.has(summary) || kept.has(summary));
  const shipped = worlds.filter(world => !merged.has(world));
  const shownIds = new Set(shown.map(({ summary }) => summary.id));
  const nameCounts = new Map<string, number>();
  for (const name of [...shown.map(({ summary }) => summary.name), ...shipped.map(world => world.definition.name)]) {
    nameCounts.set(name.trim(), (nameCounts.get(name.trim()) ?? 0) + 1);
  }
  return [
    ...shown.map(({ summary, world }) => {
      const covered = (world && latestPictures(world, worlds, input.history)?.covered(summary)) ?? summary;
      const pictured = world ? withStartForm(covered, startScreenOf(world, worlds, input.history)) : covered;
      const looksDoubled = (nameCounts.get(summary.name.trim()) ?? 0) > 1;
      return looksDoubled && distinct.has(summary) ? { ...pictured, addedByUser: true } : pictured;
    }),
    ...shipped.map(world => {
      const summary = summarizeWorld(world);
      return shownIds.has(summary.id) ? { ...summary, id: `${SHIPPED_PREFIX}${summary.id}` } : summary;
    }),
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
