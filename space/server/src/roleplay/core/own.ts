import type { MapMarkerKind } from '../contract';
import type { EngineValue, WorldDefinition } from '../vendor/yumina-engine/engine.js';
import { record, safeKey } from './data';
import { plainText } from './plain-text';
import { validValue } from './world';

export interface OwnNote { text: string | null; hides: string[] }

export interface OwnMarker {
  id: string;
  kind: MapMarkerKind;
  placeId: string;
  place: string;
  label: string | null;
  note: string | null;
}

export interface OwnNotes { variable: string; byName: Record<string, OwnNote> }
export interface OwnMarkers { variable: string; next: number; items: OwnMarker[]; hidden: string[] }
export interface OwnWriting { notes?: OwnNotes; markers?: OwnMarkers }

type Variables = Record<string, EngineValue>;
type SameName = (left: string, right: string) => boolean;

export const MAX_HIDDEN = 40;
export const MAX_NOTE_TEXT = 300;

const OWN_MARKER_ID = /^my-\d{1,9}$/;
const MAX_ITEMS = 60;
const MAX_SIGNATURE = 400;
const KINDS: readonly MapMarkerKind[] = ['note', 'supply', 'danger'];

export function isOwnMarkerId(value: unknown): value is string {
  return typeof value === 'string' && OWN_MARKER_ID.test(value);
}

export function ownMarkerIds(own: OwnWriting | undefined): ReadonlySet<unknown> {
  return new Set(own?.markers?.items.map(item => item.id));
}

export function noteText(raw: unknown): string | null {
  return plainText(record(raw) ? raw['note'] ?? raw['text'] : raw, MAX_NOTE_TEXT);
}

export function markerSignature(item: unknown): string {
  if (!record(item)) return '';
  return JSON.stringify([item['label'] ?? item['name'], item['note'], item['location'] ?? item['place'], item['x'], item['y']]).slice(0, MAX_SIGNATURE);
}

export function markerValue({ id, kind, place, label, note }: OwnMarker): Record<string, EngineValue> {
  return {
    id, type: kind, place, ...(label === null ? {} : { label }), ...(note === null ? {} : { note }),
  } as Record<string, EngineValue>;
}

function sayTheSame(item: Record<string, unknown>, own: OwnMarker): boolean {
  const spoken = item['location'] ?? item['place'];
  return (item['label'] ?? null) === own.label && (item['note'] ?? null) === own.note && (spoken === own.place || spoken === own.placeId);
}

function withOwnNotes(value: EngineValue, own: OwnNotes, isSame: SameName, fits: (value: unknown) => boolean): EngineValue {
  const notes = Object.entries(own.byName);
  const kept = Object.entries(value).filter(([key, raw]) => {
    const written = notes.find(([name]) => isSame(key, name))?.[1];
    if (!written) return true;
    return written.text === null && !written.hides.includes(noteText(raw) ?? '');
  });
  const mine = notes.flatMap(([name, { text }]) => (text === null ? [] : [[name, text] as const]));
  while (kept.length && !fits(Object.fromEntries([...kept, ...mine]))) kept.shift();
  return Object.fromEntries([...kept, ...mine]) as EngineValue;
}

function withOwnMarkers(value: readonly unknown[], own: OwnMarkers, fits: (value: unknown) => boolean): EngineValue {
  const kept = value.filter(item => !record(item) ||
    !(isOwnMarkerId(item['id']) || own.hidden.includes(markerSignature(item)) || own.items.some(mine => sayTheSame(item, mine))));
  const mine = own.items.map(markerValue);
  while (kept.length && !fits([...kept, ...mine])) kept.shift();
  return [...kept, ...mine] as EngineValue;
}

export function withOwnWriting(
  own: OwnWriting | undefined, variables: Variables, definition: WorldDefinition, isSame: SameName,
): Variables {
  if (!own) return variables;
  const next = { ...variables };
  const put = (id: string, combine: (value: EngineValue, fits: (value: unknown) => boolean) => EngineValue) => {
    const variable = definition.variables.find(item => item.id === id);
    const value = variables[id];
    if (!variable || value === undefined) return;
    const fits = (candidate: unknown) => validValue(variable, candidate);
    const combined = combine(value, fits);
    if (fits(combined)) next[id] = combined;
  };
  const { notes, markers } = own;
  if (notes) put(notes.variable, (value, fits) => (record(value) ? withOwnNotes(value, notes, isSame, fits) : value));
  if (markers) put(markers.variable, (value, fits) => (Array.isArray(value) ? withOwnMarkers(value, markers, fits) : value));
  return next;
}

export function withoutBorrowedIds(variables: Variables, variable: string, own: OwnWriting | undefined): Variables {
  const value = variables[variable];
  if (!Array.isArray(value)) return variables;
  const mine = ownMarkerIds(own);
  return {
    ...variables,
    [variable]: value.map(item => {
      if (!record(item) || !isOwnMarkerId(item['id']) || mine.has(item['id'])) return item;
      const { id: _id, ...rest } = item;
      return rest as EngineValue;
    }) as EngineValue,
  };
}

function textList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').slice(-MAX_HIDDEN) : [];
}

function nullableLine(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function savedMarker(item: unknown): OwnMarker | null {
  if (!record(item)) return null;
  const { id, placeId, place, label, note } = item;
  const kind = KINDS.find(name => name === item['kind']);
  return isOwnMarkerId(id) && kind && typeof placeId === 'string' && typeof place === 'string' && nullableLine(label) && nullableLine(note)
    ? { id, kind, placeId, place, label, note } : null;
}

export function readOwnWriting(raw: unknown): OwnWriting | undefined {
  if (!record(raw)) return undefined;
  const { notes, markers } = raw;
  const own: OwnWriting = {};
  if (record(notes) && typeof notes['variable'] === 'string' && record(notes['byName'])) {
    const byName = Object.entries(notes['byName']).flatMap(([name, item]) =>
      safeKey(name) && record(item) && nullableLine(item['text']) ? [[name, { text: item['text'], hides: textList(item['hides']) }] as const] : []);
    own.notes = { variable: notes['variable'], byName: Object.fromEntries(byName) };
  }
  if (record(markers) && typeof markers['variable'] === 'string' && Array.isArray(markers['items'])) {
    const items = markers['items'].slice(0, MAX_ITEMS).flatMap(item => savedMarker(item) ?? []);
    const used = Math.max(0, ...items.map(item => Number(item.id.slice(3))));
    const next = Number.isSafeInteger(markers['next']) ? Number(markers['next']) : 1;
    own.markers = { variable: markers['variable'], next: Math.max(next, used + 1), items, hidden: textList(markers['hidden']) };
  }
  return own.notes || own.markers ? own : undefined;
}
