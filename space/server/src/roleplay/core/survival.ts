import type { EngineValue } from '../vendor/yumina-engine/engine.js';
import { record } from './data';
import type { PresentationCharacter } from './presentation';
import type { RoleplaySession } from './session';
import { findSpeaker, mentionsName, nameLength } from './speaker';

const variableIds = { count: 'survivors', names: 'dead-names', log: 'kill-log', player: 'player-name' } as const;
const rosterEntryId = 'br-student-names';
export const playerNameVariableId = variableIds.player;

type Variables = Record<string, EngineValue>;

function studentRoster(session: RoleplaySession): readonly PresentationCharacter[] {
  const stored = session.world.presentation?.characters ?? [];
  const source = session.world.definition.entries.find(entry => entry.id === rosterEntryId)?.content;
  const numbered = source?.match(/<student_names>\s*([^\r\n]+)/u)?.[1];
  const extras = Array.from(numbered?.matchAll(/(?:^|\s)\d+\.\s*([^\n]+?)(?=\s+\d+\.\s*|$)/gu) ?? [], match => {
    const name = match[1]!.replace(/\s*\([^()]*\)\s*$/u, '').trim();
    return { id: `student:${name}`, name, portrait: null };
  });
  return [...stored, ...extras.filter(character => character.name && !findSpeaker(stored, character.name))];
}

function deathRecords(variables: Variables): string[] {
  const names = variables[variableIds.names];
  const log = variables[variableIds.log];
  return [
    ...(typeof names === 'string' ? names.split(/[,，、;；\r\n]+/u) : []),
    ...(Array.isArray(log) ? log.flatMap(item => record(item) && typeof item['victim'] === 'string' ? [item['victim']] : []) : []),
  ];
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

function addDeaths(
  deaths: Map<string, PresentationCharacter>,
  variables: Variables,
  characterFor: ReturnType<typeof speakerLookup>,
): void {
  for (const name of deathRecords(variables)) {
    const character = characterFor(name);
    if (character) deaths.set(character.id, character);
  }
}

export function mentionsCharacter(text: string, character: PresentationCharacter): boolean {
  return [character.name, ...(character.aliases ?? []).filter(alias => nameLength(alias) > 1)]
    .some(name => mentionsName(text, name));
}

export function survivalState(session: RoleplaySession) {
  const { variables } = session.world.definition;
  const count = variables.find(variable => variable.id === variableIds.count && variable.type === 'number' && !variable.formula);
  const names = variables.find(variable => variable.id === variableIds.names && variable.type === 'string');
  const log = variables.find(variable => variable.id === variableIds.log && variable.type === 'json' && Array.isArray(variable.defaultValue));
  const [opening] = session.turns;
  const startingCount = opening?.checkpoint.variables[variableIds.count];
  if (!count || !names || !log || typeof startingCount !== 'number') return undefined;

  const students = studentRoster(session);
  if (!students.length) return undefined;
  const deaths = new Map<string, PresentationCharacter>();
  const openingDeaths = new Set<string>();
  let player: PresentationCharacter = { id: '', name: session.playerName, portrait: null };
  let characterFor = speakerLookup(students, player);
  for (const turn of session.turns) {
    const values = turn.checkpoint.variables;
    const namedPlayer = playerWithName(player, values);
    if (namedPlayer !== player) {
      player = namedPlayer;
      characterFor = speakerLookup(students, player);
    }
    addDeaths(deaths, values, characterFor);
    if (turn === opening) for (const id of deaths.keys()) openingDeaths.add(id);
  }
  const deceased = Array.from(deaths.values(), character => character.id === player.id ? player : character);
  return {
    countId: count.id,
    ledgerIds: new Set([names.id, log.id]),
    deceased,
    deadSpeaker(speaker: string) {
      const character = characterFor(speaker);
      return character && deaths.has(character.id) ? character : undefined;
    },
    reconcile(values: Variables) {
      const reported = values[count.id];
      if (typeof reported !== 'number') return values;
      const allDeaths = new Map(deaths);
      const namedPlayer = playerWithName(player, values);
      addDeaths(allDeaths, values, namedPlayer === player ? characterFor : speakerLookup(students, namedPlayer));
      const newlyDead = Array.from(allDeaths.keys()).filter(id => !openingDeaths.has(id)).length;
      const survivors = Math.min(reported, Math.max(count.min ?? 0, startingCount - newlyDead));
      return survivors === reported ? values : { ...values, [count.id]: survivors };
    },
  };
}

export type SurvivalState = NonNullable<ReturnType<typeof survivalState>>;
