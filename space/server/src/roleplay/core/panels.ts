import type {
  AllyItem, BagAction, BagPanel, BagUse, ConditionItem, ConditionSeverity, CorePanel, FactItem, GaugeItem, IntelItem, KillBroadcast, KillRecord, MapMarker,
  MapMarkerKind, MapPanel, MemoriesPanel, MomentPanel, PanelPerson, PartyAttitude, PartyMember, PastDay, RiftPanel, RosterPanel, SessionPanels,
  TodayPanel, VowPanel,
} from '../contract';
import type { EngineValue, WorldDefinition } from '../vendor/yumina-engine/engine.js';
import { record } from './data';
import { PARTY_ATTITUDES } from './layout';
import type {
  BagPart, CorePart, LayoutPanel, MapPart, MemoriesPart, MomentPart, PanelLayout, PartyPart, RiftPart, RosterPart, TodayPart, VowPart,
} from './layout';
import { MAX_NOTE_TEXT, noteText, ownMarkerIds, type OwnWriting } from './own';
import { plainText, wholeNumber } from './plain-text';
import type { BagPlay, PlayDeclaration } from './play';
import { mapDisplayValue, placeIdOf, portraitOf, resolvePresentationSpeaker } from './presentation';
import type { PresentationCharacter, WorldPresentation } from './presentation';
import { scoresByCharacter, type Broadcast, type Kill, type SurvivalState } from './survival';

export interface PanelSource {
  definition: WorldDefinition;
  variables: Record<string, EngineValue>;
  labels: WorldPresentation;
  pictures: WorldPresentation | undefined;
  survival: SurvivalState | undefined;
  location: { id: string; name: string } | null;
  play?: PlayDeclaration | undefined;
  own?: OwnWriting | undefined;
  names?: Readonly<Record<string, string>> | undefined;
}

const MAX_NAME = 60;
const MAX_LINE = 120;
const MAX_NOTE = MAX_NOTE_TEXT;
const MAX_SCORE = 999;
const MAX_DAY = 9999;
const MAX_COORDINATE = 10_000;
const LIMITS = { markers: 100, bag: 60, allies: 40, conditions: 30, intel: 100, duties: 20, days: 60, party: 12 } as const;

const SEVERITIES: readonly (readonly [ConditionSeverity, readonly string[]])[] = [
  ['mild', ['mild', '경미', '경증']],
  ['moderate', ['moderate', '중간', '중등도']],
  ['severe', ['severe', '심각', '중증']],
];
const CONDITION_KINDS: Readonly<Record<string, string>> = {
  wound: '부상', injury: '부상', illness: '질병', disease: '질병', poison: '중독', poisoning: '중독',
  infection: '감염', hypothermia: '저체온증', fatigue: '피로',
};
const MARKER_KINDS: readonly (readonly [MapMarkerKind, readonly string[]])[] = [
  ['supply', ['supply', 'supplies', 'resource', '물자', '보급']],
  ['danger', ['danger', 'warning', '위험']],
];

const ATTITUDE_WORDS: readonly (readonly [PartyAttitude, readonly string[]])[] = [
  ['hostile', ['적대적', '적대적인', '적대']],
  ['wary', ['경계하는', '경계']],
  ['uncertain', ['불확실한', '불확실', '망설임', '망설이는']],
  ['curious', ['호기심 많은', '호기심']],
  ['sympathetic', ['동정적인', '동정적', '동조적']],
];

type Item = Record<string, unknown>;

function listOf(source: PanelSource, id: string, limit: number): unknown[] {
  const value = source.variables[id];
  return Array.isArray(value) ? value.slice(-limit) : [];
}

function placedListOf(source: PanelSource, id: string, limit: number): { item: unknown; at: number }[] {
  const items = listOf(source, id, limit);
  const value = source.variables[id];
  const skipped = Array.isArray(value) ? value.length - items.length : 0;
  return items.map((item, index) => ({ item, at: skipped + index }));
}

function matchedWord<T extends string>(table: readonly (readonly [T, readonly string[]])[], value: unknown): T | null {
  const word = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return table.find(([, words]) => words.includes(word))?.[0] ?? null;
}

function hasHangul(text: string): boolean {
  return /[\u3131-\u318e\uac00-\ud7a3]/u.test(text);
}

export function person(source: PanelSource, character: PresentationCharacter): PanelPerson & { id: string } {
  const pictured = resolvePresentationSpeaker(source.pictures, character.name)
    ?? source.pictures?.characters?.find(item => item.id === character.id);
  return {
    id: pictured?.id ?? character.id, name: plainText(character.name, MAX_NAME) ?? '이름 없음', portrait: pictured ? portraitOf(pictured) : null,
  };
}

function killRecord(source: PanelSource, { victim, killer, cause, day }: Kill): KillRecord {
  return { victim: person(source, victim), killer: killer && person(source, killer), cause, day };
}

export function killBroadcasts(source: PanelSource, broadcasts: readonly Broadcast[]): KillBroadcast[] {
  return broadcasts.map(broadcast => ({
    ...killRecord(source, broadcast), gained: broadcast.gained, score: broadcast.score, survivors: broadcast.survivors,
    ...(broadcast.survivorsBefore !== undefined ? { survivorsBefore: broadcast.survivorsBefore } : {}),
  }));
}

export function shownNotices(notices: unknown, messages: Readonly<Record<string, string>> = {}): string[] {
  if (!Array.isArray(notices)) return [];
  return [...new Set(notices.slice(0, 8).flatMap(notice => {
    const text = typeof notice === 'string' && Object.hasOwn(messages, notice) ? messages[notice] : notice;
    return plainText(text, MAX_LINE) ?? [];
  }))];
}

export function mapPlaces(labels: WorldPresentation, part: MapPart): { id: string; name: string }[] {
  const items = labels.locations?.items ?? [];
  const places = part.places ? part.places.flatMap(id => items.find(item => item.id === id) ?? []) : items;
  return places.map(({ id, name }) => ({ id, name }));
}

export const listedMarkerKey = (at: number): string => `at-${at}`;

export function markerKind(item: Item): MapMarkerKind {
  return matchedWord(MARKER_KINDS, item['type'] ?? item['kind']) ?? 'note';
}

function mapPanel(source: PanelSource, part: MapPart): MapPanel {
  const edit = source.play?.markers;
  const ownIds = ownMarkerIds(source.own);
  const coordinate = (value: unknown) =>
    typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= MAX_COORDINATE ? value : null;
  const markers = part.markers === undefined ? [] : placedListOf(source, part.markers, LIMITS.markers).flatMap(({ item, at }): MapMarker[] => {
    if (!record(item)) return [];
    const label = plainText(item['label'] ?? item['name'], MAX_NAME);
    const note = plainText(item['note'], MAX_NOTE);
    if (label === null && note === null) return [];
    const spoken = [item['location'], item['place'], item['label']].find(value => typeof value === 'string' && placeIdOf(source.labels, value));
    const mine = ownIds.has(item['id']);
    return [{
      kind: markerKind(item), label, note,
      x: coordinate(item['x']), y: coordinate(item['y']), placeId: typeof spoken === 'string' ? placeIdOf(source.labels, spoken) : null,
      ...(edit ? { key: mine ? String(item['id']) : listedMarkerKey(at), mine } : {}),
    }];
  });
  return {
    current: source.location, places: mapPlaces(source.labels, part), markers,
    ...(edit ? { edit: { max: edit.max, labelMax: edit.labelMax, noteMax: edit.noteMax } } : {}),
  };
}

function notesByCharacter(source: PanelSource, survival: SurvivalState, id: string): Map<string, string> {
  const notes = new Map<string, string>();
  const value = source.variables[id];
  if (!record(value)) return notes;
  for (const [name, raw] of Object.entries(value)) {
    const character = survival.characterNamed(name);
    const note = noteText(raw);
    if (character && note !== null) notes.set(character.id, note);
  }
  return notes;
}

function rosterPanel(source: PanelSource, part: RosterPart): RosterPanel | undefined {
  const { survival } = source;
  if (!survival) return undefined;
  const scores = part.scores === undefined ? new Map<string, number>() : scoresByCharacter(source.variables[part.scores], survival.characterNamed);
  const notes = part.notes === undefined ? new Map<string, string>() : notesByCharacter(source, survival, part.notes);
  const reported = source.variables[survival.countId];
  const survivors = typeof reported === 'number' ? reported : survival.total;
  return {
    members: survival.members.map(character => ({
      ...person(source, character), alive: !survival.isDead(character),
      score: scores.get(character.id) ?? null, note: notes.get(character.id) ?? null,
    })),
    survivors, total: survival.total, unnamedDeaths: Math.max(0, survival.total - survivors - survival.deathCount), hasScores: scores.size > 0,
    ...(source.play?.notes ? { noteMax: source.play.notes.maxLength } : {}),
  };
}

function shownName(source: PanelSource, { id, name }: { id: string; name: string }): string {
  const { names } = source;
  return plainText(names && Object.hasOwn(names, id) ? names[id] : name, MAX_NAME) ?? id;
}

function gauge(source: PanelSource, id: string): GaugeItem | undefined {
  const variable = source.definition.variables.find(item => item.id === id);
  const value = source.variables[id];
  if (!variable || typeof value !== 'number' || variable.min === undefined || variable.max === undefined) return undefined;
  return { id, label: shownName(source, variable), value, min: variable.min, max: variable.max };
}

function shownText(source: PanelSource, id: string): string | null {
  const value = source.variables[id];
  if (value === undefined || typeof value === 'object') return null;
  const mapped = mapDisplayValue(value, id, source.labels);
  if (mapped !== undefined) return plainText(mapped, MAX_LINE);
  return typeof value === 'boolean' ? (value ? '예' : '아니요') : plainText(value, MAX_NOTE);
}

function facts(source: PanelSource, items: readonly string[]): FactItem[] {
  return items.flatMap(id => {
    const variable = source.definition.variables.find(item => item.id === id);
    const text = shownText(source, id);
    if (!variable || text === null) return [];
    const value = source.variables[id];
    return [{ id, label: shownName(source, variable), text, value: typeof value === 'number' ? value : null }];
  });
}

export function bagItem(item: unknown): string | null {
  if (!record(item)) return plainText(item, MAX_LINE);
  const name = plainText(item['name'] ?? item['item'] ?? item['label'], MAX_LINE);
  const count = wholeNumber(item['count'] ?? item['quantity'] ?? item['qty'], 2, MAX_SCORE);
  return name !== null && count !== null ? `${name}×${count}` : name;
}

const ITEM_COUNT = /^(.*\S)\s*[×xX*]\s*(\d{1,3})$/u;

export function countedItem(text: string): { name: string; count: number } {
  const found = ITEM_COUNT.exec(text);
  return found && Number(found[2]) >= 1 ? { name: found[1]!, count: Number(found[2]) } : { name: text, count: 1 };
}

function bagUse(name: string, { eat, drink }: BagPlay): BagUse {
  const words = name.replace(/\([^()]*\)/gu, ' ').trim().split(/\s+/u);
  if (words[0] === '빈') return 'use';
  const last = words.at(-1) ?? '';
  const isOneOf = (known: readonly string[]) => known.some(word => last === word || (word.length > 1 && last.endsWith(word)));
  if (isOneOf(eat)) return 'eat';
  return isOneOf(drink) ? 'drink' : 'use';
}

function bagPanel(source: PanelSource, part: BagPart): BagPanel {
  const shown = placedListOf(source, part.source, LIMITS.bag).flatMap(({ item, at }) => {
    const text = bagItem(item);
    return text === null ? [] : [{ text, at }];
  });
  const play = source.play?.bag;
  return {
    weapon: part.weapon === undefined ? null : plainText(source.variables[part.weapon], MAX_LINE),
    items: shown.map(({ text }) => text),
    ...(play ? {
      actions: shown.map(({ text, at }): BagAction => {
        const counted = countedItem(text);
        return { index: at, ...counted, use: bagUse(counted.name, play) };
      }),
    } : {}),
  };
}

function conditions(source: PanelSource, id: string): ConditionItem[] {
  return listOf(source, id, LIMITS.conditions).flatMap((item): ConditionItem[] => {
    if (!record(item)) {
      const text = plainText(item, MAX_LINE);
      return text === null ? [] : [{ kind: null, part: null, text, severity: null }];
    }
    const rawKind = plainText(item['type'], MAX_NAME);
    const known = rawKind === null ? undefined : CONDITION_KINDS[rawKind.toLowerCase()];
    const kind = known ?? (rawKind !== null && hasHangul(rawKind) ? rawKind : null);
    const part = plainText(item['part'], MAX_NAME);
    const text = plainText(item['desc'] ?? item['description'] ?? item['note'], MAX_LINE);
    if (kind === null && part === null && text === null) return [];
    return [{ kind, part, text, severity: matchedWord(SEVERITIES, item['severity']) }];
  });
}

function namedPerson(source: PanelSource, rawName: unknown): (PanelPerson & { alive: boolean }) | undefined {
  if (typeof rawName !== 'string') return undefined;
  const student = source.survival?.characterNamed(rawName);
  if (student?.id) return { ...person(source, student), alive: !source.survival?.isDead(student) };
  const character = resolvePresentationSpeaker(source.pictures, rawName);
  if (character) return { ...person(source, character), alive: true };
  const name = plainText(rawName, MAX_NAME);
  return name === null ? undefined : { id: null, name, portrait: null, alive: true };
}

function allies(source: PanelSource, id: string): AllyItem[] {
  return listOf(source, id, LIMITS.allies).flatMap((item): AllyItem[] => {
    const fields: Item = record(item) ? item : { name: item };
    const found = namedPerson(source, fields['name']);
    if (!found) return [];
    const trust = fields['trust'];
    return [{
      ...found, note: plainText(fields['note'], MAX_NOTE),
      trust: typeof trust === 'number' && trust >= 0 && trust <= 100 ? Math.round(trust) : null,
    }];
  });
}

function intel(source: PanelSource, id: string): IntelItem[] {
  return listOf(source, id, LIMITS.intel).flatMap(item => {
    const fields: Item = record(item) ? item : { info: item };
    const text = plainText(fields['info'], MAX_NOTE);
    return text === null ? [] : [{ text, source: plainText(fields['source'], MAX_NAME), day: wholeNumber(fields['day'], 0, MAX_DAY) }];
  });
}

function percent(value: unknown): number | null {
  return typeof value === 'number' && value >= 0 && value <= 100 ? Math.round(value) : null;
}

function todayPanel(source: PanelSource, part: TodayPart): TodayPanel {
  const items = listOf(source, part.source, LIMITS.duties).flatMap(item => {
    const text = record(item) ? plainText(item['task'], MAX_LINE) : null;
    return record(item) && text !== null ? [{ text, score: percent(item['score']), note: plainText(item['note'], MAX_NOTE) }] : [];
  });
  const scores = items.flatMap(item => item.score ?? []);
  return {
    day: part.day === undefined ? null : wholeNumber(source.variables[part.day], 0, MAX_DAY), items, done: scores.length,
    average: scores.length ? Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length) : null,
  };
}

function vowPanel(source: PanelSource, part: VowPart): VowPanel | undefined {
  const text = plainText(source.variables[part.text], MAX_LINE);
  const count = wholeNumber(source.variables[part.count], 0, Number.MAX_SAFE_INTEGER);
  return text === null || count === null ? undefined : { text, count, marks: Math.min(count, part.maxMarks) };
}

function pastDays(source: PanelSource, id: string): PastDay[] {
  return listOf(source, id, LIMITS.days).flatMap((item): PastDay[] => {
    if (!record(item)) return [];
    const found = { day: wholeNumber(item['day'], 0, MAX_DAY), score: percent(item['score']), remark: plainText(item['remark'], MAX_NOTE) };
    return found.score === null && found.remark === null ? [] : [found];
  }).reverse();
}

function memoriesPanel(source: PanelSource, part: MemoriesPart): MemoriesPanel {
  const value = source.variables[part.source];
  const slots = part.slots.map(({ key, label }) => ({
    key, label, text: record(value) && Object.hasOwn(value, key) ? plainText(value[key], MAX_LINE) : null,
  }));
  return { slots, remembered: slots.filter(slot => slot.text !== null).length };
}

function momentPanel(source: PanelSource, part: MomentPart): MomentPanel {
  const shown = (id: string | undefined) => (id === undefined ? null : shownText(source, id));
  return { text: shown(part.text), place: shown(part.place), mood: shown(part.mood) };
}

function translated(value: unknown, words: Readonly<Record<string, string>> | undefined): string | null {
  const text = plainText(value, MAX_NAME);
  if (text === null) return null;
  const found = Object.entries(words ?? {}).find(([word]) => word.toLowerCase() === text.toLowerCase())?.[1];
  return found ?? (hasHangul(text) ? text : null);
}

function partyMembers(source: PanelSource, part: PartyPart): PartyMember[] {
  return listOf(source, part.source, LIMITS.party).flatMap((item): PartyMember[] => {
    if (!record(item)) return [];
    const found = namedPerson(source, item['name']);
    if (!found || (found.id === null && !hasHangul(found.name))) return [];
    const { alive: _alive, ...member } = found;
    const spoken = typeof item['toward'] === 'string' ? item['toward'].trim().toLowerCase() : '';
    const attitude = PARTY_ATTITUDES.find(name => name === spoken || part.attitudes?.[name] === spoken) ?? matchedWord(ATTITUDE_WORDS, spoken);
    return [{
      ...member, epithet: translated(item['epithet'], part.epithets), state: translated(item['state'], part.states),
      attitude, attitudeLabel: attitude === null ? translated(item['toward'], part.attitudes) : part.attitudes?.[attitude] ?? null,
    }];
  });
}

function riftPanel(source: PanelSource, part: RiftPart): RiftPanel | undefined {
  const found = gauge(source, part.value);
  return found && { ...found, step: part.steps.filter(step => found.value >= step).length };
}

function corePanel(source: PanelSource, part: CorePart): CorePanel | undefined {
  const power = gauge(source, part.power);
  const control = gauge(source, part.control);
  if (!power || !control) return undefined;
  const powerLead = power.value - control.value;
  return {
    name: part.name === undefined ? null : shownText(source, part.name), stage: part.stage === undefined ? null : shownText(source, part.stage),
    power, control, powerLead, overreach: powerLead >= part.overreach,
  };
}

function readablePanel(source: PanelSource, panel: LayoutPanel): Partial<SessionPanels> | undefined {
  try {
    return panelValue(source, panel);
  } catch {
    return undefined;
  }
}

function panelValue(source: PanelSource, panel: LayoutPanel): Partial<SessionPanels> | undefined {
  switch (panel.part) {
    case 'map': return { map: mapPanel(source, panel) };
    case 'roster': {
      const roster = rosterPanel(source, panel);
      return roster && { roster };
    }
    case 'kills': return source.survival && { kills: source.survival.kills.map(kill => killRecord(source, kill)) };
    case 'broadcast': return source.survival && {};
    case 'notices': return {};
    case 'gauges': return { gauges: panel.items.flatMap(id => gauge(source, id) ?? []) };
    case 'facts': return { facts: facts(source, panel.items) };
    case 'profile': return { profile: facts(source, panel.items) };
    case 'ledger': return { ledger: facts(source, panel.items) };
    case 'conditions': return { conditions: conditions(source, panel.source) };
    case 'bag': return { bag: bagPanel(source, panel) };
    case 'allies': return { allies: allies(source, panel.source) };
    case 'intel': return { intel: intel(source, panel.source) };
    case 'today': return { today: todayPanel(source, panel) };
    case 'vow': {
      const vow = vowPanel(source, panel);
      return vow && { vow };
    }
    case 'past-days': return { pastDays: pastDays(source, panel.source) };
    case 'memories': return { memories: memoriesPanel(source, panel) };
    case 'moment': return { moment: momentPanel(source, panel) };
    case 'party': return { party: partyMembers(source, panel) };
    case 'rift': {
      const rift = riftPanel(source, panel);
      return rift && { rift };
    }
    case 'core': {
      const core = corePanel(source, panel);
      return core && { core };
    }
  }
}

export function sessionPanels(layout: PanelLayout, source: PanelSource): SessionPanels {
  const panels: SessionPanels = { shell: layout.shell, theme: layout.theme, parts: [] };
  for (const panel of layout.panels) {
    const value = readablePanel({ ...source, names: layout.labels }, panel);
    if (!value) continue;
    panels.parts.push(panel.part);
    Object.assign(panels, value);
  }
  return panels;
}
