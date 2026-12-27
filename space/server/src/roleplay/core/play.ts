import type { Variable, WorldDefinition } from '../vendor/yumina-engine/engine.js';
import { record } from './data';
import type { LayoutPanel, PanelLayout } from './layout';

export interface NotesPlay { variable: string; maxLength: number }
export interface MarkersPlay { variable: string; max: number; labelMax: number; noteMax: number }
export interface BagPlay { variable: string; eat: string[]; drink: string[] }
export interface ThoughtsPlay { maxLength: number }

export interface PlayDeclaration {
  version: 1;
  notes?: NotesPlay;
  markers?: MarkersPlay;
  bag?: BagPlay;
  thoughts?: ThoughtsPlay;
}

export const PLAY_LIMITS = { note: 200, markers: 40, markerLabel: 30, markerNote: 200, thought: 60 } as const;

const MAX_WORDS = 40;

type Raw = Record<string, unknown>;

function isWhole(value: unknown, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= max;
}

function hasOnly(raw: unknown, keys: readonly string[]): raw is Raw {
  return record(raw) && Object.keys(raw).every(key => keys.includes(key));
}

function wordList(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= MAX_WORDS &&
    value.every(word => typeof word === 'string' && word === word.trim() && word.length > 0 && word.length <= 20);
}

function writable(definition: WorldDefinition, id: unknown, matches: (variable: Variable) => boolean): id is string {
  const variable = definition.variables.find(item => item.id === id);
  return variable !== undefined && variable.type === 'json' && !variable.internal && !variable.formula && matches(variable);
}

const isList = (variable: Variable) => Array.isArray(variable.defaultValue);
const isMap = (variable: Variable) => record(variable.defaultValue);

function partOf<T extends LayoutPanel['part']>(layout: PanelLayout, part: T): Extract<LayoutPanel, { part: T }> | undefined {
  return layout.panels.find((panel): panel is Extract<LayoutPanel, { part: T }> => panel.part === part);
}

function notesPlay(raw: unknown, definition: WorldDefinition, layout: PanelLayout): NotesPlay | undefined {
  if (!hasOnly(raw, ['variable', 'maxLength'])) return undefined;
  const { variable, maxLength } = raw;
  return writable(definition, variable, isMap) && partOf(layout, 'roster')?.notes === variable && isWhole(maxLength, PLAY_LIMITS.note)
    ? { variable, maxLength } : undefined;
}

function markersPlay(raw: unknown, definition: WorldDefinition, layout: PanelLayout): MarkersPlay | undefined {
  if (!hasOnly(raw, ['variable', 'max', 'labelMax', 'noteMax'])) return undefined;
  const { variable, max, labelMax, noteMax } = raw;
  return writable(definition, variable, isList) && partOf(layout, 'map')?.markers === variable &&
    isWhole(max, PLAY_LIMITS.markers) && isWhole(labelMax, PLAY_LIMITS.markerLabel) && isWhole(noteMax, PLAY_LIMITS.markerNote)
    ? { variable, max, labelMax, noteMax } : undefined;
}

function bagPlay(raw: unknown, definition: WorldDefinition, layout: PanelLayout): BagPlay | undefined {
  if (!hasOnly(raw, ['variable', 'eat', 'drink'])) return undefined;
  const { variable, eat = [], drink = [] } = raw;
  return writable(definition, variable, isList) && partOf(layout, 'bag')?.source === variable && wordList(eat) && wordList(drink)
    ? { variable, eat: [...eat], drink: [...drink] } : undefined;
}

function thoughtsPlay(raw: unknown): ThoughtsPlay | undefined {
  return hasOnly(raw, ['maxLength']) && isWhole(raw['maxLength'], PLAY_LIMITS.thought) ? { maxLength: raw['maxLength'] } : undefined;
}

export function fitPlay(raw: unknown, definition: WorldDefinition, layout: PanelLayout | undefined): PlayDeclaration | undefined {
  if (!record(raw) || raw['version'] !== 1) return undefined;
  const notes = layout && notesPlay(raw['notes'], definition, layout);
  const markers = layout && markersPlay(raw['markers'], definition, layout);
  const bag = layout && bagPlay(raw['bag'], definition, layout);
  const thoughts = thoughtsPlay(raw['thoughts']);
  if (!notes && !markers && !bag && !thoughts) return undefined;
  return {
    version: 1, ...(notes ? { notes } : {}), ...(markers ? { markers } : {}), ...(bag ? { bag } : {}), ...(thoughts ? { thoughts } : {}),
  };
}
