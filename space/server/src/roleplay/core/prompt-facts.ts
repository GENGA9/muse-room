import type { Entry, GameState, WorldDefinition } from '../vendor/yumina-engine/engine.js';
import { isAiReadable } from '../vendor/yumina-engine/engine.js';
import { newDeathFacts } from './background-deaths';
import { latestPictures } from './catalog';
import type { CardHistory } from './fingerprint';
import { resolvePresentationSpeaker, resolveSessionLocation } from './presentation';
import { appearanceGuide } from './prompt-guide';
import { lastTurn } from './session';
import type { RoleplaySession } from './session';
import { mentionsName, nameLength } from './speaker';
import { mentionsCharacter } from './survival';
import type { SurvivalState } from './survival';
import type { RoleplayWorld } from './world';

const maxAppearanceChars = 600;
const maxAppearancePeople = 4;
const maxDeathCauses = 1200;
const maxDeathCause = 80;
const maxUnmatchedDeaths = 10;

export function quote(data: unknown): string {
  return JSON.stringify(data).replace(/[<>&\u2028\u2029]/g, char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
}

export interface AppearanceHint {
  name: string;
  appearance: string;
}

export function appearanceHints(
  session: RoleplaySession, worlds: readonly RoleplayWorld[], history?: CardHistory, survival?: SurvivalState,
): AppearanceHint[] {
  const saved = session.world.presentation;
  const latest = latestPictures(session.world, worlds, history);
  const presentation = latest ? latest.characters : saved;
  const characters = presentation?.characters ?? [];
  const candidates = characters.filter(character =>
    character.appearance && (character.portrait || Object.keys(character.expressions ?? {}).length));
  if (!candidates.length) return [];

  const { checkpoint } = lastTurn(session);
  const place = latest
    ? latest.locationAt(checkpoint.variables, checkpoint.location, session.greetingId)
    : resolveSessionLocation(saved, checkpoint.variables, checkpoint.location);
  const mentionedIn = (text: string) => candidates.filter(character =>
    [character.name, ...(character.aliases ?? []).filter(alias => nameLength(alias) > 1)].some(name =>
      resolvePresentationSpeaker(presentation, name) === character && mentionsName(text, name)));
  const recentSpeakers = session.turns.slice(-3).reverse().flatMap(turn =>
    turn.segments.flatMap(segment => segment.kind === 'speech' && segment.speaker
      ? [resolvePresentationSpeaker(presentation, segment.speaker)]
      : []));
  const mentioned = mentionedIn(session.pending?.text ?? '');
  const ordered = new Set([
    ...mentioned,
    ...mentionedIn(place?.name ?? ''),
    ...recentSpeakers,
  ]);
  const hints: AppearanceHint[] = [];
  const living = [...ordered].filter(character => character && !survival?.deadSpeaker(character.name));
  const requested = mentioned.filter(character => survival?.deadSpeaker(character.name));
  for (const character of [...living, ...requested]) {
    if (!character?.appearance || !candidates.includes(character)) continue;
    const hint = { name: character.name, appearance: character.appearance };
    if (appearanceGuide.length + quote([...hints, hint]).length <= maxAppearanceChars) {
      hints.push(hint);
      if (hints.length === maxAppearancePeople) break;
    }
  }
  return hints;
}

function textIn(value: unknown): string {
  return typeof value === 'string' ? value : typeof value === 'object' ? JSON.stringify(value) ?? '' : '';
}

function namesIn(text: string, characters: SurvivalState['deceased']): string[] {
  return text ? characters.filter(character => mentionsCharacter(text, character)).map(character => character.name) : [];
}

export function deathFacts(
  survival: SurvivalState, definition: WorldDefinition, state: GameState, memory: string | null, hasBackgroundDeaths: boolean,
) {
  const { deceased, deathRecords, living, unmatchedDeaths } = survival;
  const survivors = state.variables[survival.countId];
  const unnamedDeaths = typeof survivors === 'number' ? survival.unnamedDeaths(survivors) : 0;
  const causeLength = Math.min(maxDeathCause, Math.floor(maxDeathCauses / Math.max(1, deathRecords.length)));
  const deceasedInMemory = namesIn(memory ?? '', deceased);
  const deceasedInState = Object.fromEntries(definition.variables
    .filter(variable => !survival.ledgerIds.has(variable.id) && isAiReadable(variable, state, definition.worldbooks))
    .map(variable => [variable.id, namesIn(textIn(state.variables[variable.id]), deceased)] as const)
    .filter(([, names]) => names.length));
  return {
    deceased: deceased.map(character => character.name),
    ...(deceased.length ? {
      deathRecords: deathRecords.map(({ character, day, cause }) => {
        const known = [day === null ? null : `${day}일차`, cause && Array.from(cause).slice(0, causeLength).join('').trim()].filter(Boolean);
        return `${character.name}: ${known.join(', ') || '사망'}`;
      }),
    } : {}),
    ...(hasBackgroundDeaths ? { newDeaths: newDeathFacts(survival.deathCounts, survival.deathsBeforeStory) } : {}),
    ...(deceased.length || unnamedDeaths || hasBackgroundDeaths ? { living: living.map(character => character.name) } : {}),
    ...(unnamedDeaths ? { unnamedDeaths } : {}),
    ...(unmatchedDeaths.length ? { unmatchedDeaths: unmatchedDeaths.slice(-maxUnmatchedDeaths) } : {}),
    ...(deceasedInMemory.length ? { deceasedInMemory } : {}),
    ...(Object.keys(deceasedInState).length ? { deceasedInState } : {}),
  };
}

export function entriesForLiving(entries: readonly Entry[], survival: SurvivalState | undefined, action: string): Entry[] {
  if (!survival?.deceased.length) return [...entries];
  return entries.flatMap(entry => {
    const deceased = survival.deadSpeaker(entry.name);
    if (!deceased) return [withDeathMarks(entry, survival)];
    return entry.role !== 'greeting' && mentionsCharacter(action, deceased) ? [{ ...entry, alwaysSend: true, keywords: [] }] : [];
  });
}

function withDeathMarks(entry: Entry, survival: SurvivalState): Entry {
  if (entry.id !== survival.rosterEntryId) return entry;
  const content = entry.content.replace(/(^|\s)(\d+\.\s*)([^\n]+?)(?=\s+\d+\.\s*|\r?\n|$)/gu, (whole, before: string, number: string, name: string) =>
    survival.deadSpeaker(name) ? `${before}${number}${name}(사망)` : whole);
  return { ...entry, content };
}
