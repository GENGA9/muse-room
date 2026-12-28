import type { PlayerEdit } from '../contract';
import type { EngineValue } from '../vendor/yumina-engine/engine.js';
import { latestPictures, type PanelScreen } from './catalog';
import { record } from './data';
import type { CardHistory } from './fingerprint';
import type { LayoutPanel } from './layout';
import {
  isOwnMarkerId, markerSignature, MAX_HIDDEN, noteText, ownMarkerIds, withOwnWriting, withoutBorrowedIds,
  type OwnMarker, type OwnMarkers, type OwnNotes, type OwnWriting,
} from './own';
import { bagItem, countedItem, listedMarkerKey, mapPlaces, markerKind, person, type PanelSource } from './panels';
import { plainText } from './plain-text';
import { engineState, labelsOf, lastTurn, sameStudent, screenOf, type RoleplaySession } from './session';
import { survivalState, type SurvivalState } from './survival';
import { validValue, type RoleplayWorld } from './world';

export const EDIT_WHILE_WAITING = '뮤즈가 답을 쓰는 동안에는 고칠 수 없어요. 답이 온 뒤에 다시 저장해 주세요.';
export const EDIT_CONFLICT = '그 사이에 이야기가 바뀌어 저장하지 않았어요. 지금 내용을 확인하고 다시 저장해 주세요.';

const NOT_ALLOWED = '이 이야기에서는 직접 고칠 수 없는 값이에요.';
const BREAKS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu;

type Variables = Record<string, EngineValue>;

interface EditContext {
  session: RoleplaySession;
  screen: PanelScreen;
  survival: SurvivalState | undefined;
  variables: Variables;
  pictures: PanelSource['pictures'];
}

interface Written {
  own?: OwnWriting;
  variables?: Variables;
}

function writtenLine(raw: string, max: number, name: string): string | null {
  const text = raw.normalize('NFC').replace(BREAKS, ' ').replace(/\s+/gu, ' ').trim();
  if (Array.from(text).length > max) throw new Error(`${name}은(는) ${max}자까지 쓸 수 있어요.`);
  if (!text) return null;
  const shown = plainText(text, max);
  if (shown === null) throw new Error(`${name}에 화면에 보여 줄 수 없는 글이 들어 있어요.`);
  return shown;
}

function partOf<T extends LayoutPanel['part']>(screen: PanelScreen, part: T): Extract<LayoutPanel, { part: T }> | undefined {
  return screen.layout.panels.find((panel): panel is Extract<LayoutPanel, { part: T }> => panel.part === part);
}

function writeNote(context: EditContext, edit: Extract<PlayerEdit, { kind: 'note' }>): Written | null {
  const { session, screen, survival, variables } = context;
  const rules = screen.play?.notes;
  if (!rules || !survival) throw new Error(NOT_ALLOWED);
  const source: PanelSource = {
    definition: session.world.definition, variables, labels: screen.labels, pictures: context.pictures, survival, location: null,
  };
  const student = survival.members.find(member => member.id === edit.characterId || person(source, member).id === edit.characterId);
  if (!student) throw new Error('명단에 없는 학생이에요.');
  const text = writtenLine(edit.text, rules.maxLength, '메모');
  const isSame = sameStudent(survival);
  const saved = variables[rules.variable];
  const current = Object.entries(record(saved) ? saved : {}).find(([name]) => isSame(name, student.name));
  const shown = current ? noteText(current[1]) : null;
  if (text === shown) return null;
  const old = session.own?.notes?.variable === rules.variable ? session.own.notes : undefined;
  const byName = { ...old?.byName };
  const hides = [...new Set([...(byName[student.name]?.hides ?? []), ...(shown === null ? [] : [shown])])].slice(-MAX_HIDDEN);
  byName[student.name] = { text, hides };
  const notes: OwnNotes = { variable: rules.variable, byName };
  return { own: { ...session.own, notes } };
}

function markersOf({ session, screen }: EditContext): { rules: NonNullable<NonNullable<PanelScreen['play']>['markers']>; markers: OwnMarkers } {
  const rules = screen.play?.markers;
  if (!rules) throw new Error(NOT_ALLOWED);
  const old = session.own?.markers?.variable === rules.variable ? session.own.markers : undefined;
  return { rules, markers: old ?? { variable: rules.variable, next: 1, items: [], hidden: [] } };
}

function listedMarker({ session, variables }: EditContext, variable: string, key: string): Record<string, unknown> {
  const list = variables[variable];
  const found = Array.isArray(list) ? list.find((_, at) => listedMarkerKey(at) === key) : undefined;
  if (!record(found) || ownMarkerIds(session.own).has(found['id'])) throw new Error(EDIT_CONFLICT);
  return found;
}

function withHidden(markers: OwnMarkers, item: Record<string, unknown>): OwnMarkers {
  return { ...markers, hidden: [...new Set([...markers.hidden, markerSignature(item)])].slice(-MAX_HIDDEN) };
}

function saveMarker(context: EditContext, edit: Extract<PlayerEdit, { kind: 'save-marker' }>): Written | null {
  const { session, screen } = context;
  const { rules, markers } = markersOf(context);
  const part = partOf(screen, 'map');
  const place = part && mapPlaces(screen.labels, part).find(item => item.id === edit.placeId);
  if (!place) throw new Error('지도에 없는 장소예요.');
  const label = writtenLine(edit.label, rules.labelMax, '표시 이름');
  const note = writtenLine(edit.note, rules.noteMax, '표시 메모');
  if (label === null && note === null) throw new Error('표시 이름이나 메모를 적어 주세요.');
  const fields = { placeId: place.id, place: place.name, label, note };
  const isSame = (item: OwnMarker) => item.placeId === place.id && item.label === label && item.note === note;
  if (edit.key !== null && isOwnMarkerId(edit.key)) {
    const old = markers.items.find(item => item.id === edit.key);
    if (!old) throw new Error(EDIT_CONFLICT);
    if (isSame(old)) return null;
    return { own: { ...session.own, markers: { ...markers, items: markers.items.map(item => (item === old ? { ...item, ...fields } : item)) } } };
  }
  const replaced = edit.key === null ? null : listedMarker(context, rules.variable, edit.key);
  if (!replaced && markers.items.some(isSame)) return null;
  if (markers.items.length >= rules.max) throw new Error(`내 표시는 ${rules.max}개까지 둘 수 있어요. 안 쓰는 표시를 지워 주세요.`);
  const added: OwnMarker = { id: `my-${markers.next}`, kind: replaced ? markerKind(replaced) : 'note', ...fields };
  const base = replaced ? withHidden(markers, replaced) : markers;
  return { own: { ...session.own, markers: { ...base, next: markers.next + 1, items: [...markers.items, added] } } };
}

function removeMarker(context: EditContext, key: string): Written {
  const { rules, markers } = markersOf(context);
  if (!isOwnMarkerId(key)) return { own: { ...context.session.own, markers: withHidden(markers, listedMarker(context, rules.variable, key)) } };
  if (!markers.items.some(item => item.id === key)) throw new Error(EDIT_CONFLICT);
  return { own: { ...context.session.own, markers: { ...markers, items: markers.items.filter(item => item.id !== key) } } };
}

function withOneLess(item: EngineValue, text: string): EngineValue | null {
  const { name, count } = countedItem(text);
  if (count <= 1) return null;
  if (!record(item)) return `${name}×${count - 1}`;
  const field = ['count', 'quantity', 'qty'].find(key => item[key] === count);
  return field ? { ...item, [field]: count - 1 } as EngineValue : null;
}

function discard({ screen, variables }: EditContext, edit: Extract<PlayerEdit, { kind: 'discard' }>): Written {
  const rules = screen.play?.bag;
  if (!rules) throw new Error(NOT_ALLOWED);
  const list = variables[rules.variable];
  const item = Array.isArray(list) ? list[edit.index] as EngineValue | undefined : undefined;
  if (!Array.isArray(list) || item === undefined || bagItem(item) !== edit.item) throw new Error(EDIT_CONFLICT);
  const left = edit.all ? null : withOneLess(item, edit.item);
  const items = list.flatMap((old, at) => (at !== edit.index ? [old] : left === null ? [] : [left]));
  return { variables: { ...variables, [rules.variable]: items as EngineValue } };
}

function writtenBy(context: EditContext, edit: PlayerEdit): Written | null {
  switch (edit.kind) {
    case 'note': return writeNote(context, edit);
    case 'save-marker': return saveMarker(context, edit);
    case 'remove-marker': return removeMarker(context, edit.key);
    case 'discard': return discard(context, edit);
  }
}

export function editSession(session: RoleplaySession, input: {
  revision: number;
  edit: PlayerEdit;
  now: number;
  latestWorlds?: readonly RoleplayWorld[];
  cardHistory?: CardHistory;
}): RoleplaySession {
  if (session.pending && session.problem === null) throw new Error(EDIT_WHILE_WAITING);
  if (session.revision !== input.revision) throw new Error(EDIT_CONFLICT);
  const screen = screenOf(session, input.latestWorlds, input.cardHistory);
  if (!screen?.play) throw new Error(NOT_ALLOWED);
  const survival = survivalState(session);
  const latest = latestPictures(session.world, input.latestWorlds ?? [], input.cardHistory);
  const { variables } = engineState(session, survival ?? null, labelsOf(session, screen));
  const written = writtenBy({
    session, screen, survival, variables, pictures: latest ? latest.characters : session.world.presentation,
  }, input.edit);
  if (!written) return session;
  const { definition } = session.world;
  const own = written.own ?? session.own;
  const markerVariable = screen.play.markers?.variable;
  const base = written.variables ?? variables;
  const cleaned = markerVariable === undefined ? base : withoutBorrowedIds(base, markerVariable, session.own);
  const next = withOwnWriting(own, cleaned, definition, sameStudent(survival));
  if (definition.variables.some(variable => next[variable.id] !== variables[variable.id] && !validValue(variable, next[variable.id])) ||
      !holdsOwnWriting(own, next)) {
    throw new Error('적은 글이 너무 많아 저장하지 못했어요. 안 쓰는 메모나 표시를 지워 주세요.');
  }
  const turn = lastTurn(session);
  if (!Number.isFinite(input.now)) throw new Error('세션 시각이 올바르지 않습니다.');
  return {
    ...session, updatedAt: input.now, revision: session.revision + 1, ...(own ? { own } : {}),
    turns: [...session.turns.slice(0, -1), { ...turn, checkpoint: { ...turn.checkpoint, variables: next } }],
  };
}

function holdsOwnWriting(own: OwnWriting | undefined, variables: Variables): boolean {
  const notes = own?.notes && variables[own.notes.variable];
  const markers = own?.markers && variables[own.markers.variable];
  const isNoted = !own?.notes || (record(notes) && Object.entries(own.notes.byName).every(([name, { text }]) => text === null || notes[name] === text));
  const ids = new Set(Array.isArray(markers) ? markers.map(item => (record(item) ? item['id'] : undefined)) : []);
  return isNoted && (!own?.markers || own.markers.items.every(item => ids.has(item.id)));
}
