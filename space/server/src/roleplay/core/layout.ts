import type { PanelPart, PanelShell, PanelTheme, PartyAttitude } from '../contract';
import type { Variable, WorldDefinition } from '../vendor/yumina-engine/engine.js';
import { record, safeKey } from './data';
import type { WorldPresentation } from './presentation';
import { survivalLedgerIds } from './survival';

export const PARTY_ATTITUDES: readonly PartyAttitude[] = ['hostile', 'wary', 'uncertain', 'curious', 'sympathetic'];

export interface MapPart { part: 'map'; location: string; markers?: string; places?: string[] }
export interface RosterPart { part: 'roster'; dead: string; scores?: string; notes?: string }
export interface SourcePart { part: 'kills' | 'broadcast' | 'conditions' | 'allies' | 'intel' | 'past-days'; source: string }
export interface NoticesPart { part: 'notices'; messages?: Record<string, string> }
export interface ItemsPart { part: 'gauges' | 'facts' | 'profile' | 'ledger'; items: string[] }
export interface BagPart { part: 'bag'; source: string; weapon?: string }
export interface TodayPart { part: 'today'; source: string; day?: string }
export interface VowPart { part: 'vow'; text: string; count: string; maxMarks: number }
export interface MemoriesPart { part: 'memories'; source: string; slots: { key: string; label: string }[] }
export interface MomentPart { part: 'moment'; text: string; place?: string; mood?: string }
export interface PartyPart {
  part: 'party';
  source: string;
  epithets?: Record<string, string>;
  states?: Record<string, string>;
  attitudes?: Record<string, string>;
}
export interface RiftPart { part: 'rift'; value: string; steps: number[] }
export interface CorePart { part: 'core'; power: string; control: string; name?: string; stage?: string; overreach: number }

export type LayoutPanel =
  | MapPart | RosterPart | SourcePart | NoticesPart | ItemsPart | BagPart | TodayPart | VowPart
  | MemoriesPart | MomentPart | PartyPart | RiftPart | CorePart;

export interface PanelLayout {
  version: 1;
  shell: PanelShell;
  theme: PanelTheme;
  labels?: Record<string, string>;
  panels: LayoutPanel[];
}

type Raw = Record<string, unknown>;
type Shape = 'text' | 'number' | 'gauge' | 'list' | 'map' | 'shown';

const SHELLS: readonly PanelShell[] = ['terminal', 'fridge', 'photo-strip', 'party-masthead'];
const THEMES: readonly PanelTheme[] = ['night-red', 'cream-paper', 'pink-album', 'ember-cave'];

class LayoutError extends Error {}

function fail(reason: string): never {
  throw new LayoutError(reason);
}

function oneOf<T extends string>(allowed: readonly T[], value: unknown): T {
  return allowed.find(item => item === value) ?? fail(String(value));
}

function onlyKeys(raw: Raw, allowed: readonly string[]): void {
  if (Object.keys(raw).some(key => !allowed.includes(key))) fail('unknown key');
}

function isHidden(variable: Variable, presentation: WorldPresentation | undefined): boolean {
  return variable.internal === true || presentation?.stats?.[variable.id]?.tier === 'hidden';
}

function hasShape(variable: Variable, shape: Shape): boolean {
  switch (shape) {
    case 'text': return variable.type === 'string';
    case 'number': return variable.type === 'number';
    case 'gauge': return variable.type === 'number' && variable.min !== undefined && variable.max !== undefined && variable.max > variable.min;
    case 'list': return variable.type === 'json' && Array.isArray(variable.defaultValue);
    case 'map': return variable.type === 'json' && record(variable.defaultValue);
    case 'shown': return variable.type !== 'json';
  }
}

function panelReader(raw: Raw, definition: WorldDefinition, presentation: WorldPresentation | undefined) {
  const variable = (field: string, shape: Shape, hiddenAllowed = false): string => {
    const id = raw[field];
    const found = typeof id === 'string' ? definition.variables.find(item => item.id === id) : undefined;
    if (!found || !hasShape(found, shape) || (found.internal || (!hiddenAllowed && isHidden(found, presentation)))) return fail(field);
    return found.id;
  };
  const optional = (field: string, shape: Shape, hiddenAllowed = false): Record<string, string> =>
    raw[field] === undefined ? {} : { [field]: variable(field, shape, hiddenAllowed) };
  const items = (shape: Shape): string[] => {
    const ids = raw['items'];
    if (!Array.isArray(ids) || !ids.length || ids.length > 24 || new Set(ids).size !== ids.length) return fail('items');
    return ids.map(id => panelReader({ id }, definition, presentation).variable('id', shape));
  };
  const labels = (field: string, max = 80): Record<string, Record<string, string>> => {
    const value = raw[field];
    if (value === undefined) return {};
    if (!record(value)) return fail(field);
    const entries = Object.entries(value);
    const valid = entries.length <= max && entries.every(([key, label]) =>
      safeKey(key) && key.trim() && key.length <= 160 && typeof label === 'string' && label.trim() && label.length <= 120);
    return valid ? { [field]: Object.fromEntries(entries) as Record<string, string> } : fail(field);
  };
  const whole = (field: string, min: number, max: number, fallback: number): number => {
    const value = raw[field] ?? fallback;
    return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : fail(field);
  };
  return { variable, optional, items, labels, whole };
}

function mapPart(raw: Raw, read: ReturnType<typeof panelReader>, presentation: WorldPresentation | undefined): MapPart {
  onlyKeys(raw, ['part', 'location', 'markers', 'places']);
  const known = new Set(presentation?.locations?.items.map(item => item.id));
  const places = raw['places'];
  if (places !== undefined && (!Array.isArray(places) || !places.length || new Set(places).size !== places.length ||
      !places.every(id => known.has(id)))) fail('places');
  return {
    part: 'map', location: read.variable('location', 'text'), ...read.optional('markers', 'list', true),
    ...(places !== undefined ? { places: places as string[] } : {}),
  };
}

function memorySlots(value: unknown): MemoriesPart['slots'] {
  if (!Array.isArray(value) || !value.length || value.length > 20) return fail('slots');
  const slots = value.map(slot => {
    if (!record(slot)) return fail('slots');
    onlyKeys(slot, ['key', 'label']);
    const { key, label } = slot;
    if (typeof key !== 'string' || !safeKey(key) || !key.trim() || key.length > 40 ||
        typeof label !== 'string' || !label.trim() || label.length > 40) return fail('slots');
    return { key, label: label.trim() };
  });
  return new Set(slots.map(slot => slot.key)).size === slots.length ? slots : fail('slots');
}

function riftSteps(value: unknown): number[] {
  if (!Array.isArray(value) || !value.length || value.length > 6 ||
      !value.every((step, index) => typeof step === 'number' && Number.isFinite(step) && (index === 0 || step > value[index - 1]))) {
    return fail('steps');
  }
  return [...value];
}

function parsePanel(raw: unknown, definition: WorldDefinition, presentation: WorldPresentation | undefined): LayoutPanel {
  if (!record(raw)) return fail('panel');
  const read = panelReader(raw, definition, presentation);
  const part = raw['part'] as PanelPart;
  switch (part) {
    case 'map': return mapPart(raw, read, presentation);
    case 'roster':
      onlyKeys(raw, ['part', 'dead', 'scores', 'notes']);
      if (raw['dead'] !== survivalLedgerIds.names) return fail('dead');
      return {
        part, dead: read.variable('dead', 'text', true), ...read.optional('scores', 'text', true), ...read.optional('notes', 'map', true),
      };
    case 'kills':
    case 'broadcast':
      onlyKeys(raw, ['part', 'source']);
      if (raw['source'] !== survivalLedgerIds.log) return fail('source');
      return { part, source: read.variable('source', 'list', true) };
    case 'conditions':
    case 'allies':
    case 'intel':
    case 'past-days':
      onlyKeys(raw, ['part', 'source']);
      return { part, source: read.variable('source', 'list') };
    case 'notices':
      onlyKeys(raw, ['part', 'messages']);
      return { part, ...read.labels('messages') };
    case 'gauges':
      onlyKeys(raw, ['part', 'items']);
      return { part, items: read.items('gauge') };
    case 'facts':
    case 'profile':
    case 'ledger':
      onlyKeys(raw, ['part', 'items']);
      return { part, items: read.items('shown') };
    case 'bag':
      onlyKeys(raw, ['part', 'source', 'weapon']);
      return { part, source: read.variable('source', 'list'), ...read.optional('weapon', 'text') };
    case 'today':
      onlyKeys(raw, ['part', 'source', 'day']);
      return { part, source: read.variable('source', 'list'), ...read.optional('day', 'number') };
    case 'vow':
      onlyKeys(raw, ['part', 'text', 'count', 'maxMarks']);
      return {
        part, text: read.variable('text', 'text', true), count: read.variable('count', 'number', true),
        maxMarks: read.whole('maxMarks', 1, 100, 14),
      };
    case 'memories':
      onlyKeys(raw, ['part', 'source', 'slots']);
      return { part, source: read.variable('source', 'map'), slots: memorySlots(raw['slots']) };
    case 'moment':
      onlyKeys(raw, ['part', 'text', 'place', 'mood']);
      return { part, text: read.variable('text', 'text'), ...read.optional('place', 'text'), ...read.optional('mood', 'text') };
    case 'party': {
      onlyKeys(raw, ['part', 'source', 'epithets', 'states', 'attitudes']);
      const attitudes = read.labels('attitudes');
      Object.keys(attitudes['attitudes'] ?? {}).forEach(key => oneOf(PARTY_ATTITUDES, key));
      return { part, source: read.variable('source', 'list'), ...read.labels('epithets'), ...read.labels('states'), ...attitudes };
    }
    case 'rift':
      onlyKeys(raw, ['part', 'value', 'steps']);
      return { part, value: read.variable('value', 'gauge'), steps: riftSteps(raw['steps']) };
    case 'core':
      onlyKeys(raw, ['part', 'power', 'control', 'name', 'stage', 'overreach']);
      return {
        part, power: read.variable('power', 'gauge'), control: read.variable('control', 'gauge'),
        ...read.optional('name', 'text'), ...read.optional('stage', 'text'), overreach: read.whole('overreach', 1, 1000, 30),
      };
    default: return fail(String(part));
  }
}

function labelEntry(id: string, label: unknown, definition: WorldDefinition, presentation: WorldPresentation | undefined): [string, string] {
  const variable = definition.variables.find(item => item.id === id);
  if (!variable || isHidden(variable, presentation)) return fail('labels');
  return typeof label === 'string' && label.trim() && label.length <= 40 ? [id, label.trim()] : fail('labels');
}

function variableLabels(raw: unknown, definition: WorldDefinition, presentation: WorldPresentation | undefined): Pick<PanelLayout, 'labels'> {
  if (raw === undefined) return {};
  if (!record(raw) || Object.keys(raw).length > 40) return fail('labels');
  return { labels: Object.fromEntries(Object.entries(raw).map(([id, label]) => labelEntry(id, label, definition, presentation))) };
}

function attempt<T>(work: () => T): T | undefined {
  try {
    return work();
  } catch (error) {
    if (error instanceof LayoutError) return undefined;
    throw error;
  }
}

export function parseLayout(
  raw: unknown,
  definition: WorldDefinition,
  presentation: WorldPresentation | undefined,
): PanelLayout | undefined {
  return attempt((): PanelLayout => {
    if (!record(raw) || raw['version'] !== 1 || !Array.isArray(raw['panels']) || !raw['panels'].length || raw['panels'].length > 24) {
      return fail('layout');
    }
    onlyKeys(raw, ['version', 'shell', 'theme', 'labels', 'panels']);
    const panels = raw['panels'].map(panel => parsePanel(panel, definition, presentation));
    if (new Set(panels.map(panel => panel.part)).size !== panels.length) return fail('panels');
    return {
      version: 1, shell: oneOf(SHELLS, raw['shell']), theme: oneOf(THEMES, raw['theme']),
      ...variableLabels(raw['labels'], definition, presentation), panels,
    };
  });
}

export function fitLayout(
  layout: PanelLayout,
  definition: WorldDefinition,
  presentation: WorldPresentation | undefined,
): PanelLayout | undefined {
  const panels = layout.panels.flatMap(panel => attempt(() => parsePanel(panel, definition, presentation)) ?? []);
  if (!panels.length) return undefined;
  const { labels, ...rest } = layout;
  if (!labels) return { ...rest, panels };
  const fitted = Object.entries(labels).flatMap(([id, label]) => {
    const entry = attempt(() => labelEntry(id, label, definition, presentation));
    return entry ? [entry] : [];
  });
  return { ...rest, labels: Object.fromEntries(fitted), panels };
}
