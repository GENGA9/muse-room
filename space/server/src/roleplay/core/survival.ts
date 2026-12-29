import type { Effect, EngineValue } from '../vendor/yumina-engine/engine.js';
import type { DeathCount } from './background-deaths';
import { readBroadcasts, type MarkedKill } from './broadcast';
import { record } from './data';
import { deadActionFinder } from './dead-actors';
import { plainText, wholeNumber } from './plain-text';
import type { PresentationCharacter } from './presentation';
import type { ActorSegment } from './reply';
import type { RoleplaySession } from './session';
import { findSpeaker, mentionsName, nameLength } from './speaker';

const variableIds = {
  count: 'survivors', names: 'dead-names', log: 'kill-log', player: 'player-name', day: 'day-count',
  scores: 'npc-kp', playerScore: 'user-kp',
} as const;
const rosterEntryId = 'br-student-names';
export const playerNameVariableId = variableIds.player;
export const dayVariableId = variableIds.day;
export const survivalScoreIds = { npc: variableIds.scores, player: variableIds.playerScore } as const;
export const survivalLedgerIds = { names: variableIds.names, log: variableIds.log } as const;

const MAX_CAUSE = 160;
const MAX_UNMATCHED_NAME = 40;
const MAX_DAY = 9999;
const MAX_SCORE = 999;

type Variables = Record<string, EngineValue>;

export interface Kill {
  victim: PresentationCharacter;
  killer: PresentationCharacter | null;
  cause: string | null;
  day: number | null;
}

export interface Death {
  character: PresentationCharacter;
  cause: string | null;
  day: number | null;
}

export interface Broadcast extends Kill {
  gained: number | null;
  score: number | null;
  survivors: number;
  survivorsBefore?: number;
}

function listedStudents(session: RoleplaySession): string[] {
  const source = session.world.definition.entries.find(entry => entry.id === rosterEntryId)?.content;
  const numbered = source?.match(/<student_names>\s*([^\r\n]+)/u)?.[1];
  return Array.from(numbered?.matchAll(/(?:^|\s)\d+\.\s*([^\n]+?)(?=\s+\d+\.\s*|$)/gu) ?? [],
    match => match[1]!.replace(/\s*\([^()]*\)\s*$/u, '').trim()).filter(Boolean);
}

function studentRoster(session: RoleplaySession, listed: readonly string[]): readonly PresentationCharacter[] {
  const stored = session.world.presentation?.characters ?? [];
  const extras = listed.map(name => ({ id: `student:${name}`, name, portrait: null }));
  return [...stored, ...extras.filter(character => !findSpeaker(stored, character.name))];
}

function deathRecords(variables: Variables): string[] {
  const names = variables[variableIds.names];
  const log = variables[variableIds.log];
  return [
    ...(typeof names === 'string' ? [names] : []),
    ...(Array.isArray(log) ? log.flatMap(item => record(item) && typeof item['victim'] === 'string' ? [item['victim']] : []) : []),
  ];
}

function bareRecordName(text: string): string {
  return text.replace(/^\s*\d{1,3}\s*[.)]\s*/u, '').replace(/\s*(?:[:：]|\s[-–—]\s).*$/u, '').trim();
}

function recordedNames(text: string, characterFor: CharacterLookup): string[] {
  return text.split(/[,，、;；\r\n]+/u).flatMap(piece => {
    if (characterFor(piece)) return [piece];
    return piece.split(/[|/]/u).map(part => characterFor(part) ? part : bareRecordName(part)).filter(Boolean);
  });
}

function recordedPeople(texts: readonly string[], characterFor: CharacterLookup): PresentationCharacter[] {
  return texts.flatMap(text => recordedNames(text, characterFor)).flatMap(name => characterFor(name) ?? []);
}

function playerWithName(player: PresentationCharacter, variables: Variables): PresentationCharacter {
  const value = variables[variableIds.player];
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name === player.name) return player;
  return { ...player, name, aliases: [...new Set([player.name, ...(player.aliases ?? [])])].filter(alias => alias !== name) };
}

function speakerLookup(students: readonly PresentationCharacter[], player: PresentationCharacter) {
  const roster = [...students, player];
  const cache = new Map<string, PresentationCharacter | undefined>();
  return (speaker: string) => {
    const name = speaker.trim();
    if (!name) return undefined;
    if (!cache.has(name)) cache.set(name, findSpeaker(roster, name));
    return cache.get(name);
  };
}

type CharacterLookup = ReturnType<typeof speakerLookup>;

function addDeaths(
  deaths: Map<string, PresentationCharacter>,
  variables: Variables,
  characterFor: CharacterLookup,
): void {
  for (const character of recordedPeople(deathRecords(variables), characterFor)) deaths.set(character.id, character);
}

export function mentionsCharacter(text: string, character: PresentationCharacter): boolean {
  return [character.name, ...(character.aliases ?? []).filter(alias => nameLength(alias) > 1)]
    .some(name => mentionsName(text, name));
}

function loggedKills(variables: Variables, characterFor: CharacterLookup): Kill[] {
  const log = variables[variableIds.log];
  if (!Array.isArray(log)) return [];
  return log.flatMap((item): Kill[] => {
    if (!record(item) || typeof item['victim'] !== 'string') return [];
    return recordedPeople([item['victim']], characterFor).map(victim => ({
      victim,
      killer: typeof item['killer'] === 'string' ? characterFor(item['killer']) ?? null : null,
      cause: plainText(item['method'], MAX_CAUSE),
      day: wholeNumber(item['day'], 1, MAX_DAY),
    }));
  });
}

interface MarkedDeath extends Kill {
  gained: number | null;
  score: number | null;
}

function markedDeaths(kills: readonly MarkedKill[], characterFor: CharacterLookup, day: number | null): MarkedDeath[] {
  return kills.flatMap(kill => kill.victims.flatMap((name): MarkedDeath[] => {
    const victim = characterFor(name);
    if (!victim) return [];
    return [{
      victim,
      killer: kill.killer === null ? null : characterFor(kill.killer) ?? null,
      cause: plainText(kill.cause, MAX_CAUSE),
      day: kill.day ?? day,
      gained: kill.gained,
      score: kill.score,
    }];
  }));
}

function currentDay(variables: Variables): number | null {
  return wholeNumber(variables[variableIds.day], 1, MAX_DAY);
}

function scoreEntries(value: unknown, characterFor: CharacterLookup) {
  if (typeof value !== 'string') return [];
  return value.split(/[|\r\n]+/u).map(entry => entry.trim()).filter(Boolean).map(text => {
    const found = /^([^:：]{1,80})[:：]\s*(\d{1,3})\s*(?:kp)?$/iu.exec(text);
    return { text, character: found ? characterFor(found[1]!) : undefined, score: Number(found?.[2]) };
  });
}

export function scoresByCharacter(value: unknown, characterFor: CharacterLookup): Map<string, number> {
  return new Map(scoreEntries(value, characterFor).flatMap(({ character, score }) => (character ? [[character.id, score] as const] : [])));
}

export function unreadScores(value: unknown, characterFor: CharacterLookup): string[] {
  return scoreEntries(value, characterFor).flatMap(({ text, character }) => (character ? [] : [text.slice(0, MAX_UNMATCHED_NAME)]));
}

function scoreOf(killer: PresentationCharacter | null, player: PresentationCharacter, variables: Variables, characterFor: CharacterLookup): number | null {
  if (!killer) return null;
  if (killer.id === player.id) return wholeNumber(variables[variableIds.playerScore], 0, MAX_SCORE);
  return scoresByCharacter(variables[variableIds.scores], characterFor).get(killer.id) ?? null;
}

function marksIn(texts: readonly string[], characterFor: CharacterLookup) {
  return readBroadcasts(texts, name => characterFor(name) !== undefined);
}

function completed<T extends Kill>(kill: T, other: Kill | undefined): T {
  return {
    ...kill, killer: kill.killer ?? other?.killer ?? null, cause: kill.cause ?? other?.cause ?? null, day: kill.day ?? other?.day ?? null,
  };
}

function survivorCounts(before: number | null, after: number, kills: number): Pick<Broadcast, 'survivors' | 'survivorsBefore'>[] {
  return Array.from({ length: kills }, (_, index) => {
    if (before === null || before - after < kills) return { survivors: after };
    return { survivorsBefore: before - index, survivors: index === kills - 1 ? after : before - index - 1 };
  });
}

export function survivalState(session: RoleplaySession) {
  const { variables } = session.world.definition;
  const count = variables.find(variable => variable.id === variableIds.count && variable.type === 'number' && !variable.formula);
  const names = variables.find(variable => variable.id === variableIds.names && variable.type === 'string');
  const log = variables.find(variable => variable.id === variableIds.log && variable.type === 'json' && Array.isArray(variable.defaultValue));
  const [opening] = session.turns;
  const startingCount = opening?.checkpoint.variables[variableIds.count];
  if (!count || !names || !log || typeof startingCount !== 'number') return undefined;

  const listed = listedStudents(session);
  const students = studentRoster(session, listed);
  if (!students.length) return undefined;
  const deaths = new Map<string, PresentationCharacter>();
  const openingDeaths = new Set<string>();
  const firstDays = new Map<string, number | null>();
  const kills = new Map<string, Kill>();
  const broadcasts = new Map<number, Broadcast[]>();
  const spokenTexts = new Map<number, string[]>();
  const deathCounts: DeathCount[] = [];
  let player: PresentationCharacter = { id: '', name: session.playerName, portrait: null };
  let characterFor = speakerLookup(students, player);
  let survivorsSoFar: number | null = null;
  const survivorsWith = (reported: number, dead: ReadonlyMap<string, unknown>) => {
    const newlyDead = Array.from(dead.keys()).filter(id => !openingDeaths.has(id)).length;
    return Math.min(reported, Math.max(count.min ?? 0, startingCount - newlyDead));
  };
  for (const turn of session.turns) {
    const values = turn.checkpoint.variables;
    const namedPlayer = playerWithName(player, values);
    if (namedPlayer !== player) {
      player = namedPlayer;
      characterFor = speakerLookup(students, player);
    }
    const { kills: found, texts } = marksIn(turn.segments.map(segment => segment.display), characterFor);
    const marked = new Map(markedDeaths(found, characterFor, currentDay(values)).map(kill => [kill.victim.id, kill]));
    const logged = new Map(loggedKills(values, characterFor).map(kill => [kill.victim.id, kill]));
    addDeaths(deaths, values, characterFor);
    for (const { victim } of marked.values()) deaths.set(victim.id, victim);
    if (turn === opening) for (const id of deaths.keys()) openingDeaths.add(id);
    const day = currentDay(values);
    const newlyNamed = Array.from(deaths.keys()).filter(id => !firstDays.has(id));
    for (const id of newlyNamed) firstDays.set(id, turn === opening ? null : day);

    const announced = new Set([...(turn === opening ? [] : logged.keys()), ...marked.keys()].filter(id => !kills.has(id)));
    for (const [id, kill] of [...marked, ...logged]) kills.set(id, completed(kill, kills.get(id)));
    const reported = values[count.id];
    const survivors = survivorsWith(typeof reported === 'number' ? reported : startingCount, deaths);
    deathCounts.push({
      total: startingCount - survivors, day,
      namedFromEarlierDays: newlyNamed.filter(id => (kills.get(id)?.day ?? Infinity) < (day ?? 0)).length,
    });
    if (announced.size) {
      const counts = survivorCounts(survivorsSoFar, survivors, announced.size);
      broadcasts.set(turn.id, Array.from(announced, (id, index): Broadcast => {
        const mark = marked.get(id);
        const kill = kills.get(id)!;
        return { ...kill, gained: mark?.gained ?? null, score: mark?.score ?? scoreOf(kill.killer, player, values, characterFor), ...counts[index]! };
      }));
    }
    survivorsSoFar = survivors;
    if (found.length) spokenTexts.set(turn.id, texts);
  }
  const named = (character: PresentationCharacter) => (character.id === player.id ? player : character);
  const deceased = Array.from(deaths.values(), named);
  const listedMembers = listed.flatMap(name => {
    const character = findSpeaker(students, name);
    return character ? [character] : [];
  });
  const members = [...new Set(listedMembers.length ? listedMembers : students)];

  const lookupFor = (values: Variables) => {
    const namedPlayer = playerWithName(player, values);
    return namedPlayer === player ? characterFor : speakerLookup(students, namedPlayer);
  };
  const deathsWith = (values: Variables, replyDeaths: ReadonlyMap<string, PresentationCharacter>) => {
    const allDeaths = new Map([...deaths, ...replyDeaths]);
    addDeaths(allDeaths, values, lookupFor(values));
    return allDeaths;
  };
  const unmatchedNames = (values: Variables): string[] => {
    const lookup = lookupFor(values);
    return [...new Set(deathRecords(values).flatMap(text => recordedNames(text, lookup))
      .filter(name => !lookup(name)).flatMap(name => plainText(name, MAX_UNMATCHED_NAME) ?? []))];
  };
  const reconcileWith = (replyDeaths: ReadonlyMap<string, PresentationCharacter>) => (values: Variables) => {
    const reported = values[count.id];
    if (typeof reported !== 'number') return values;
    const survivors = survivorsWith(reported, deathsWith(values, replyDeaths));
    return survivors === reported ? values : { ...values, [count.id]: survivors };
  };

  const unrecordedKills = (marked: readonly MarkedDeath[]) => (values: Variables): Effect[] => {
    const loggedIds = new Set(loggedKills(values, characterFor).map(kill => kill.victim.id));
    const namedIds = new Set(recordedPeople(deathRecords({ [variableIds.names]: values[variableIds.names] ?? '' }), characterFor)
      .map(character => character.id));
    return marked.flatMap(({ victim, killer, cause, day }): Effect[] => {
      const effects: Effect[] = [];
      if (!loggedIds.has(victim.id)) {
        effects.push({
          variableId: log.id, operation: 'push',
          value: {
            victim: named(victim).name,
            ...(killer ? { killer: named(killer).name } : {}),
            ...(cause !== null ? { method: cause } : {}),
            ...(day !== null ? { day } : {}),
          },
        });
        loggedIds.add(victim.id);
      }
      if (!namedIds.has(victim.id)) {
        effects.push({ variableId: names.id, operation: 'append', value: `,${named(victim).name}` });
        namedIds.add(victim.id);
      }
      return effects;
    });
  };

  const total = Math.max(count.max ?? 0, startingCount);
  const lastValues = session.turns.at(-1)?.checkpoint.variables ?? {};
  let findDeadActions: ReturnType<typeof deadActionFinder> | undefined;

  return {
    countId: count.id,
    ledgerIds: new Set<string>([names.id, log.id]),
    rosterEntryId,
    deceased,
    deathRecords: deceased.map((character): Death => {
      const kill = kills.get(character.id);
      return { character, cause: kill?.cause ?? null, day: kill?.day ?? firstDays.get(character.id) ?? null };
    }),
    living: members.filter(character => !deaths.has(character.id)),
    unmatchedDeaths: unmatchedNames(lastValues),
    unnamedDeaths: (survivors: number) => Math.max(0, total - survivors - deaths.size),
    members: [...members, ...students.filter(character => deaths.has(character.id) && !members.includes(character))],
    total,
    deathCounts,
    deathsBeforeStory: total - startingCount,
    kills: Array.from(kills.values(), kill => ({ ...kill, victim: named(kill.victim), killer: kill.killer && named(kill.killer) })),
    broadcastsOf: (turnId: number) => broadcasts.get(turnId) ?? [],
    textsWithoutBroadcasts: (turnId: number) => spokenTexts.get(turnId),
    playerId: player.id,
    characterNamed: (name: string) => characterFor(name),
    isDead: (character: PresentationCharacter) => deaths.has(character.id),
    deadSpeaker(speaker: string) {
      const character = characterFor(speaker);
      return character && deaths.has(character.id) ? character : undefined;
    },
    deadActions(segment: ActorSegment, seq: number, texts: readonly string[]) {
      findDeadActions ??= deadActionFinder([
        ...students.map(character => ({ character, watched: deaths.has(character.id) && character.id !== player.id })),
        { character: player, watched: false },
      ]);
      return findDeadActions({ kind: segment.kind, display: texts[seq] ?? segment.display });
    },
    textsWithoutMarks: (segments: readonly ActorSegment[]) => marksIn(segments.map(segment => segment.display), characterFor).texts,
    deathReport(before: Variables, after: Variables) {
      const known = new Set(unmatchedNames(before));
      return {
        named: deathsWith(after, new Map()).size - deaths.size,
        unmatched: unmatchedNames(after).filter(name => !known.has(name)),
      };
    },
    reconcile: reconcileWith(new Map()),
    withReply(segments: readonly ActorSegment[]) {
      const { kills: found } = marksIn(segments.map(segment => segment.display), characterFor);
      return {
        reconcile: reconcileWith(new Map(markedDeaths(found, characterFor, null).map(({ victim }) => [victim.id, victim]))),
        recordsFor: (values: Variables) => unrecordedKills(markedDeaths(found, characterFor, currentDay(values)))(values),
      };
    },
  };
}

export type SurvivalState = NonNullable<ReturnType<typeof survivalState>>;
