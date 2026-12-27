import type { SessionLocation, Stat, StatChange, StatDisplay, StatItem, StatTier, WorldCoverArt } from '../contract';
import { isAiWritable } from '../vendor/yumina-engine/engine.js';
import type { EngineValue, GameState, Variable, WorldDefinition } from '../vendor/yumina-engine/engine.js';
import { record, safeKey } from './data';
import type { PanelLayout } from './layout';
import type { ActorSegment } from './reply';
import { exactSpeakerMatches, findSpeaker } from './speaker';
import type { PlayDeclaration } from './play';
import type { StartFormDeclaration, StartLook } from './start-form';

export type PresentationStatTier = StatTier | 'hidden';

export interface PresentationLocation {
  id: string;
  name: string;
  background: string | null;
  variants?: Record<string, string>;
}

export interface PresentationLocations {
  items: PresentationLocation[];
  variable?: string;
  valueMap?: Record<string, string>;
  timeVariable?: string;
  timeMap?: Record<string, string>;
  defaultLocation?: string;
  openingLocations?: Record<string, string>;
}

export interface PresentationCharacter {
  id: string;
  name: string;
  aliases?: string[];
  portrait: string | null;
  appearance?: string;
  expressions?: Record<string, string>;
  fallbackExpression?: string;
  voiceId?: string | null;
}

export interface PresentationListSchema {
  textKey: string;
  scoreKey?: string;
  pendingScore?: number;
  noteKey?: string;
  dayKey?: string;
}

export interface PresentationStatRule {
  tier?: PresentationStatTier;
  display?: StatDisplay;
  valueMap?: Record<string, string>;
  hideEmpty?: boolean;
  list?: PresentationListSchema;
  labelVariable?: string;
  countVariable?: string;
  maxMarks?: number;
}

export interface WorldPresentation {
  locations?: PresentationLocations;
  characters?: PresentationCharacter[];
  stats?: Record<string, PresentationStatRule>;
  layout?: PanelLayout;
  start?: StartFormDeclaration;
  startLook?: StartLook;
  play?: PlayDeclaration;
}

const SAFE_MEDIA_ID = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const DEAD_NAMES_ID = 'dead-names';
const VALID_TIERS = new Set<PresentationStatTier>(['primary', 'detail', 'hidden']);
const VALID_DISPLAYS = new Set<StatDisplay>(['bar', 'badge', 'text', 'checklist', 'log', 'tally']);

export function isSafeMediaId(value: unknown): value is string {
  return typeof value === 'string' && SAFE_MEDIA_ID.test(value);
}

function requireMediaId(value: unknown, label: string): string {
  if (!isSafeMediaId(value)) {
    throw new Error(`허용되지 않는 그림 또는 식별자 ID입니다 (${label}).`);
  }
  return value;
}

function nullableMediaId(value: unknown, label: string): string | null {
  if (value === null || value === undefined) return null;
  return requireMediaId(value, label);
}

function parseStringMap(value: unknown, label: string, maxEntries = 100): Record<string, string> {
  if (!record(value)) throw new Error(`대응표 형식이 올바르지 않습니다 (${label}).`);
  const entries = Object.entries(value);
  if (entries.length > maxEntries) throw new Error(`대응표 항목이 너무 많습니다 (${label}).`);
  const out: Record<string, string> = {};
  for (const [key, item] of entries) {
    if (!safeKey(key) || !key.trim() || key.length > 120 || typeof item !== 'string' || !item.trim() || item.length > 120) {
      throw new Error(`대응표 항목이 올바르지 않습니다 (${label}).`);
    }
    out[key] = item;
  }
  return out;
}

function parseMediaMap(value: unknown, label: string, maxEntries = 40): Record<string, string> {
  if (!record(value)) throw new Error(`그림 변형 맵 형식이 올바르지 않습니다 (${label}).`);
  const entries = Object.entries(value);
  if (entries.length > maxEntries) throw new Error(`그림 변형 항목이 너무 많습니다 (${label}).`);
  const out: Record<string, string> = {};
  for (const [key, item] of entries) {
    if (!safeKey(key) || !isSafeMediaId(key)) {
      throw new Error(`그림 변형 키가 올바르지 않습니다 (${label}).`);
    }
    out[key] = requireMediaId(item, `${label}.${key}`);
  }
  return out;
}

function parseLocations(
  raw: unknown,
  ids: { variables: ReadonlySet<string>; greetings: ReadonlySet<string> },
): PresentationLocations {
  if (!record(raw) || !Array.isArray(raw['items']) || raw['items'].length > 60) {
    throw new Error('장소 표현 선언이 올바르지 않습니다.');
  }
  const seen = new Set<string>();
  const items: PresentationLocation[] = raw['items'].map((entry, index) => {
    if (!record(entry)) throw new Error(`장소 항목이 올바르지 않습니다 (#${index}).`);
    const id = requireMediaId(entry['id'], `locations.items[${index}].id`);
    if (seen.has(id)) throw new Error(`장소 ID가 중복되었습니다 (${id}).`);
    seen.add(id);
    if (typeof entry['name'] !== 'string' || !entry['name'].trim() || entry['name'].length > 80) {
      throw new Error(`장소 이름이 올바르지 않습니다 (${id}).`);
    }
    const background = nullableMediaId(entry['background'], `locations.${id}.background`);
    const variants = entry['variants'] !== undefined ? parseMediaMap(entry['variants'], `locations.${id}.variants`) : undefined;
    return {
      id,
      name: entry['name'].trim(),
      background,
      ...(variants ? { variants } : {}),
    };
  });

  let variable: string | undefined;
  if (raw['variable'] !== undefined) {
    if (typeof raw['variable'] !== 'string' || !ids.variables.has(raw['variable'])) {
      throw new Error('장소 상태 변수를 찾을 수 없습니다.');
    }
    variable = raw['variable'];
  }

  let valueMap: Record<string, string> | undefined;
  if (raw['valueMap'] !== undefined) {
    valueMap = parseStringMap(raw['valueMap'], 'locations.valueMap', 120);
    for (const target of Object.values(valueMap)) {
      if (!seen.has(target)) throw new Error(`장소 대응표의 대상 ID를 찾을 수 없습니다 (${target}).`);
    }
  }

  let timeVariable: string | undefined;
  if (raw['timeVariable'] !== undefined) {
    if (typeof raw['timeVariable'] !== 'string' || !ids.variables.has(raw['timeVariable'])) {
      throw new Error('시간대 상태 변수를 찾을 수 없습니다.');
    }
    timeVariable = raw['timeVariable'];
  }

  let timeMap: Record<string, string> | undefined;
  if (raw['timeMap'] !== undefined) {
    timeMap = parseStringMap(raw['timeMap'], 'locations.timeMap', 40);
    for (const target of Object.values(timeMap)) {
      requireMediaId(target, 'locations.timeMap');
    }
  }

  let defaultLocation: string | undefined;
  if (raw['defaultLocation'] !== undefined) {
    if (typeof raw['defaultLocation'] !== 'string' || !seen.has(raw['defaultLocation'])) {
      throw new Error('기본 장소 ID를 찾을 수 없습니다.');
    }
    defaultLocation = raw['defaultLocation'];
  }

  let openingLocations: Record<string, string> | undefined;
  if (raw['openingLocations'] !== undefined) {
    openingLocations = parseStringMap(raw['openingLocations'], 'locations.openingLocations', 40);
    for (const [greetingId, locId] of Object.entries(openingLocations)) {
      if (!ids.greetings.has(greetingId) || !seen.has(locId)) {
        throw new Error(`시작 장면 장소 대응이 올바르지 않습니다 (${greetingId}).`);
      }
    }
  }

  return {
    items,
    ...(variable !== undefined ? { variable } : {}),
    ...(valueMap !== undefined ? { valueMap } : {}),
    ...(timeVariable !== undefined ? { timeVariable } : {}),
    ...(timeMap !== undefined ? { timeMap } : {}),
    ...(defaultLocation !== undefined ? { defaultLocation } : {}),
    ...(openingLocations !== undefined ? { openingLocations } : {}),
  };
}

function parseCharacters(raw: unknown): PresentationCharacter[] {
  if (!Array.isArray(raw) || raw.length > 80) throw new Error('등장인물 표현 선언이 올바르지 않습니다.');
  const seen = new Set<string>();
  return raw.map((entry, index) => {
    if (!record(entry)) throw new Error(`등장인물 항목이 올바르지 않습니다 (#${index}).`);
    const id = requireMediaId(entry['id'], `characters[${index}].id`);
    if (seen.has(id)) throw new Error(`등장인물 ID가 중복되었습니다 (${id}).`);
    seen.add(id);
    if (typeof entry['name'] !== 'string' || !entry['name'].trim() || entry['name'].length > 80) {
      throw new Error(`등장인물 이름이 올바르지 않습니다 (${id}).`);
    }
    let aliases: string[] | undefined;
    if (entry['aliases'] !== undefined) {
      if (!Array.isArray(entry['aliases']) || entry['aliases'].length > 20 ||
          !entry['aliases'].every(alias => typeof alias === 'string' && alias.trim().length > 0 && alias.length <= 80)) {
        throw new Error(`등장인물 별칭이 올바르지 않습니다 (${id}).`);
      }
      aliases = entry['aliases'].map(alias => alias.trim());
    }
    const portrait = nullableMediaId(entry['portrait'], `characters.${id}.portrait`);
    const appearance = entry['appearance'];
    if (appearance !== undefined &&
        (typeof appearance !== 'string' || !appearance.trim() || appearance.length > 120)) {
      throw new Error(`등장인물 외모 설명이 올바르지 않습니다 (${id}).`);
    }
    const expressions = entry['expressions'] !== undefined
      ? parseMediaMap(entry['expressions'], `characters.${id}.expressions`)
      : undefined;
    let fallbackExpression: string | undefined;
    if (entry['fallbackExpression'] !== undefined) {
      fallbackExpression = requireMediaId(entry['fallbackExpression'], `characters.${id}.fallbackExpression`);
    }
    const voiceId = entry['voiceId'] !== undefined
      ? nullableMediaId(entry['voiceId'], `characters.${id}.voiceId`)
      : undefined;
    return {
      id,
      name: entry['name'].trim(),
      ...(aliases ? { aliases } : {}),
      portrait,
      ...(typeof appearance === 'string' ? { appearance: appearance.trim() } : {}),
      ...(expressions ? { expressions } : {}),
      ...(fallbackExpression ? { fallbackExpression } : {}),
      ...(voiceId !== undefined ? { voiceId } : {}),
    };
  });
}

export function portraitOf(character: PresentationCharacter): string | null {
  const expressions = character.expressions ?? {};
  const fallback = character.fallbackExpression;
  return character.portrait
    ?? (fallback ? expressions[fallback] : undefined)
    ?? expressions['normal']
    ?? Object.values(expressions)[0]
    ?? null;
}

export function coverArtOf(presentation: WorldPresentation | undefined): WorldCoverArt | undefined {
  const locations = presentation?.locations;
  const start = locations?.items.find(item => item.id === locations.defaultLocation);
  const background = start?.background ?? locations?.items.find(item => item.background)?.background ?? null;
  const portrait = presentation?.characters?.map(portraitOf).find(Boolean) ?? null;
  return background || portrait ? { background, portrait } : undefined;
}

function parseListSchema(raw: unknown, label: string): PresentationListSchema {
  if (!record(raw) || typeof raw['textKey'] !== 'string' || !safeKey(raw['textKey']) || !raw['textKey'].trim()) {
    throw new Error(`목록 표시 스키마가 올바르지 않습니다 (${label}).`);
  }
  const optionalKey = (field: string): string | undefined => {
    const val = raw[field];
    if (val === undefined) return undefined;
    if (typeof val !== 'string' || !safeKey(val) || !val.trim() || val.length > 64) {
      throw new Error(`목록 표시 키가 올바르지 않습니다 (${label}.${field}).`);
    }
    return val;
  };
  const scoreKey = optionalKey('scoreKey');
  const noteKey = optionalKey('noteKey');
  const dayKey = optionalKey('dayKey');
  let pendingScore: number | undefined;
  if (raw['pendingScore'] !== undefined) {
    if (typeof raw['pendingScore'] !== 'number' || !Number.isFinite(raw['pendingScore'])) {
      throw new Error(`대기 점수 기준이 올바르지 않습니다 (${label}).`);
    }
    pendingScore = raw['pendingScore'];
  }
  return {
    textKey: raw['textKey'],
    ...(scoreKey !== undefined ? { scoreKey } : {}),
    ...(pendingScore !== undefined ? { pendingScore } : {}),
    ...(noteKey !== undefined ? { noteKey } : {}),
    ...(dayKey !== undefined ? { dayKey } : {}),
  };
}

function parseStats(raw: unknown, variableIds: ReadonlySet<string>): Record<string, PresentationStatRule> {
  if (!record(raw)) throw new Error('상태 표시 선언이 올바르지 않습니다.');
  const out: Record<string, PresentationStatRule> = {};
  for (const [varId, rule] of Object.entries(raw)) {
    if (!safeKey(varId) || !variableIds.has(varId) || !record(rule)) {
      throw new Error(`상태 표시 대상 변수가 올바르지 않습니다 (${varId}).`);
    }
    let tier: PresentationStatTier | undefined;
    if (rule['tier'] !== undefined) {
      if (typeof rule['tier'] !== 'string' || !VALID_TIERS.has(rule['tier'] as PresentationStatTier)) {
        throw new Error(`상태 표시 등급이 올바르지 않습니다 (${varId}).`);
      }
      tier = rule['tier'] as PresentationStatTier;
    }
    let display: StatDisplay | undefined;
    if (rule['display'] !== undefined) {
      if (typeof rule['display'] !== 'string' || !VALID_DISPLAYS.has(rule['display'] as StatDisplay)) {
        throw new Error(`상태 표시 방식이 올바르지 않습니다 (${varId}).`);
      }
      display = rule['display'] as StatDisplay;
    }
    const valueMap = rule['valueMap'] !== undefined ? parseStringMap(rule['valueMap'], `stats.${varId}.valueMap`) : undefined;
    let hideEmpty: boolean | undefined;
    if (rule['hideEmpty'] !== undefined) {
      if (typeof rule['hideEmpty'] !== 'boolean') throw new Error(`빈 값 숨김 설정이 올바르지 않습니다 (${varId}).`);
      hideEmpty = rule['hideEmpty'];
    }
    const list = rule['list'] !== undefined ? parseListSchema(rule['list'], `stats.${varId}.list`) : undefined;
    let labelVariable: string | undefined;
    if (rule['labelVariable'] !== undefined) {
      if (typeof rule['labelVariable'] !== 'string' || !variableIds.has(rule['labelVariable'])) {
        throw new Error(`연결 문구 변수를 찾을 수 없습니다 (${varId}).`);
      }
      labelVariable = rule['labelVariable'];
    }
    let countVariable: string | undefined;
    if (rule['countVariable'] !== undefined) {
      if (typeof rule['countVariable'] !== 'string' || !variableIds.has(rule['countVariable'])) {
        throw new Error(`연결 횟수 변수를 찾을 수 없습니다 (${varId}).`);
      }
      countVariable = rule['countVariable'];
    }
    let maxMarks: number | undefined;
    if (rule['maxMarks'] !== undefined) {
      if (typeof rule['maxMarks'] !== 'number' || !Number.isSafeInteger(rule['maxMarks']) || rule['maxMarks'] < 1 || rule['maxMarks'] > 100) {
        throw new Error(`최대 획 수가 올바르지 않습니다 (${varId}).`);
      }
      maxMarks = rule['maxMarks'];
    }
    out[varId] = {
      ...(tier !== undefined ? { tier } : {}),
      ...(display !== undefined ? { display } : {}),
      ...(valueMap !== undefined ? { valueMap } : {}),
      ...(hideEmpty !== undefined ? { hideEmpty } : {}),
      ...(list !== undefined ? { list } : {}),
      ...(labelVariable !== undefined ? { labelVariable } : {}),
      ...(countVariable !== undefined ? { countVariable } : {}),
      ...(maxMarks !== undefined ? { maxMarks } : {}),
    };
  }
  return out;
}

export function parsePresentation(
  raw: unknown,
  ids: { variables: ReadonlySet<string>; greetings: ReadonlySet<string> },
): WorldPresentation | undefined {
  if (raw === undefined) return undefined;
  if (!record(raw)) throw new Error('presentation 선언은 객체여야 합니다.');
  const locations = raw['locations'] !== undefined ? parseLocations(raw['locations'], ids) : undefined;
  const characters = raw['characters'] !== undefined ? parseCharacters(raw['characters']) : undefined;
  const stats = raw['stats'] !== undefined ? parseStats(raw['stats'], ids.variables) : undefined;
  if (!locations && !characters && !stats) return {};
  return {
    ...(locations ? { locations } : {}),
    ...(characters ? { characters } : {}),
    ...(stats ? { stats } : {}),
  };
}

function lookupLocationByValue(locations: PresentationLocations, rawValue: EngineValue | undefined): string | null {
  if (rawValue === undefined || rawValue === null) return null;
  const key = String(rawValue).trim();
  if (!key) return null;
  const mapped = locations.valueMap?.[key] ?? key;
  if (locations.items.some(item => item.id === mapped)) return mapped;
  if (typeof rawValue !== 'string') return null;
  const normalized = placeKey(rawValue);
  return locations.items.find(item => placeKey(item.id) === normalized || placeKey(item.name) === normalized)?.id
    ?? Object.entries(locations.valueMap ?? {}).find(([spoken]) => placeKey(spoken) === normalized)?.[1]
    ?? null;
}

function placeKey(text: string): string {
  return text.normalize('NFKC').trim().toLowerCase().replace(/[\s_-]+/g, ' ');
}

export function placeIdOf(presentation: WorldPresentation | undefined, spoken: string): string | null {
  return presentation?.locations ? lookupLocationByValue(presentation.locations, spoken) : null;
}

export function placeNameOf(
  presentation: WorldPresentation | undefined,
  variableId: string,
  value: unknown,
): string | undefined {
  const locations = presentation?.locations;
  if (!locations || locations.variable !== variableId || typeof value !== 'string' || !value.trim()) return undefined;
  const placeId = lookupLocationByValue(locations, value);
  return locations.items.find(item => item.id === placeId)?.name;
}

function listedNames(text: string): string {
  return text.split(/[,，、;；\r\n]+/u).map(name => name.trim()).filter(Boolean).join(', ');
}

export function presentSavedChanges(
  presentation: WorldPresentation | undefined,
  changes: readonly StatChange[],
): StatChange[] {
  return changes.flatMap(change => {
    if (change.id === DEAD_NAMES_ID) {
      const names = { from: listedNames(change.from), to: listedNames(change.to) };
      return names.from === names.to ? [] : [{ ...change, ...names }];
    }
    if (change.id !== presentation?.locations?.variable) return [{ ...change }];
    const from = placeNameOf(presentation, change.id, change.from) ?? change.from;
    const to = placeNameOf(presentation, change.id, change.to) ?? change.to;
    return from === to ? [] : [{ ...change, from, to }];
  });
}

export function resolveInitialLocation(
  presentation: WorldPresentation | undefined,
  variables: Record<string, EngineValue>,
  greetingId: string,
): string | null | undefined {
  const locations = presentation?.locations;
  if (!locations || !locations.items.length) return undefined;
  if (locations.variable) {
    const fromVar = lookupLocationByValue(locations, variables[locations.variable]);
    if (fromVar) return fromVar;
  }
  const fromOpening = locations.openingLocations?.[greetingId];
  if (fromOpening && locations.items.some(item => item.id === fromOpening)) return fromOpening;
  return locations.defaultLocation ?? locations.items[0]?.id ?? null;
}

export function resolveNextLocation(
  presentation: WorldPresentation | undefined,
  variables: Record<string, EngineValue>,
  previousLocation: string | null | undefined,
  replyLocation: string | null | undefined,
): string | null | undefined {
  const locations = presentation?.locations;
  if (!locations || !locations.items.length) return undefined;
  if (locations.variable) {
    const fromVar = lookupLocationByValue(locations, variables[locations.variable]);
    if (fromVar) return fromVar;
    return previousLocation ?? locations.defaultLocation ?? null;
  }
  if (typeof replyLocation === 'string' && locations.items.some(item => item.id === replyLocation)) {
    return replyLocation;
  }
  return previousLocation ?? locations.defaultLocation ?? locations.items[0]?.id ?? null;
}

export function resolveSessionLocation(
  presentation: WorldPresentation | undefined,
  variables: Record<string, EngineValue>,
  savedLocation: string | null | undefined,
): SessionLocation | null | undefined {
  const locations = presentation?.locations;
  if (!locations || !locations.items.length) return undefined;
  const activeId = locations.variable
    ? (lookupLocationByValue(locations, variables[locations.variable]) ?? savedLocation ?? locations.defaultLocation ?? null)
    : (savedLocation ?? locations.defaultLocation ?? locations.items[0]?.id ?? null);
  const place = activeId ? locations.items.find(item => item.id === activeId) : undefined;
  if (!place) return null;

  let variant: string | null = null;
  if (locations.timeVariable) {
    const rawTime = variables[locations.timeVariable];
    if (rawTime !== undefined && rawTime !== null) {
      const key = String(rawTime).trim();
      const mapped = locations.timeMap?.[key] ?? (isSafeMediaId(key) ? key : null);
      if (mapped) variant = mapped;
    }
  }
  const background = (variant ? place.variants?.[variant] : undefined) ?? place.background;
  return {
    id: place.id,
    name: place.name,
    background,
    ...(variant !== null ? { variant } : {}),
  };
}

export function resolveLatestSessionLocation(
  saved: WorldPresentation | undefined,
  latest: WorldPresentation | undefined,
  variables: Record<string, EngineValue>,
  savedLocation: string | null | undefined,
  greetingId: string,
): SessionLocation | null | undefined {
  const oldLocation = resolveSessionLocation(saved, variables, savedLocation);
  const locations = latest?.locations;
  if (!locations?.items.length) return oldLocation;
  const fromVariable = locations.variable ? lookupLocationByValue(locations, variables[locations.variable]) : null;
  const currentId = fromVariable ?? oldLocation?.id ?? savedLocation
    ?? resolveInitialLocation(latest, variables, greetingId);
  return resolveSessionLocation(latest, variables, currentId) ?? oldLocation;
}

export function mergePortraitCharacters(
  saved: WorldPresentation | undefined,
  latest: WorldPresentation | undefined,
): WorldPresentation | undefined {
  if (!latest?.characters?.length) return saved;
  const previous = new Map(saved?.characters?.map(character => [character.id, character]));
  const characters = latest.characters.map(character => {
    const former = previous.get(character.id);
    previous.delete(character.id);
    if (!former) return character;
    return { ...character, aliases: [former.name, ...(former.aliases ?? []), ...(character.aliases ?? [])] };
  });
  return { characters: [...characters, ...previous.values()] };
}

function spokenNames(character: PresentationCharacter): string[] {
  return [character.name, ...(character.aliases ?? [])].map(name => name.trim().toLowerCase());
}

function resolveExactCharacter(
  characters: readonly PresentationCharacter[],
  name: string,
): PresentationCharacter | undefined {
  const matches = exactSpeakerMatches(characters, name);
  return matches.length === 1 ? matches[0] : undefined;
}

export function fillMissingPortraits(
  saved: WorldPresentation | undefined,
  latest: WorldPresentation | undefined,
  sameContent: boolean,
): WorldPresentation | undefined {
  if (!latest?.characters?.length) return saved;
  const own = saved?.characters ?? [];
  if (!own.length) return { characters: latest.characters };
  const ownNames = new Set(own.flatMap(spokenNames));
  const freeNames = (names: readonly string[]) => names.filter(name => !ownNames.has(name.trim().toLowerCase()));
  const donors = new Map<PresentationCharacter, PresentationCharacter>();
  for (const character of own) {
    const donor = latest.characters.find(({ id }) => id === character.id);
    const names = spokenNames(character);
    const samePerson = donor && (sameContent || spokenNames(donor).some(name => names.includes(name)));
    const match = samePerson ? donor : resolveExactCharacter(latest.characters, character.name);
    if (match) donors.set(character, match);
  }
  const filled = own.map(character => {
    const donor = donors.get(character);
    if (!donor) return character;
    const aliases = [...(character.aliases ?? []), ...freeNames([donor.name, ...(donor.aliases ?? [])])];
    const named = { ...character, ...(aliases.length ? { aliases } : {}) };
    if (portraitOf(character) !== null) return named;
    return {
      ...donor, ...named, portrait: donor.portrait, ...(donor.expressions ? { expressions: donor.expressions } : {}),
    };
  });
  const used = new Set(donors.values());
  const others = latest.characters.filter(character => !used.has(character) && freeNames([character.name]).length)
    .map(character => (character.aliases ? { ...character, aliases: freeNames(character.aliases) } : character));
  return { characters: [...filled, ...others] };
}

export function resolveFilledSessionLocation(
  saved: WorldPresentation | undefined,
  latest: WorldPresentation | undefined,
  variables: Record<string, EngineValue>,
  savedLocation: string | null | undefined,
  greetingId: string,
): SessionLocation | null | undefined {
  if (!saved?.locations?.items.length) {
    return resolveLatestSessionLocation(saved, latest, variables, savedLocation, greetingId);
  }
  const own = resolveSessionLocation(saved, variables, savedLocation);
  if (!own || own.background) return own;
  const place = latest?.locations?.items.find(item => item.id === own.id && placeKey(item.name) === placeKey(own.name));
  const background = (own.variant ? place?.variants?.[own.variant] : undefined) ?? place?.background;
  return background ? { ...own, background } : own;
}

export function resolveSegmentPortraits(
  presentation: WorldPresentation | undefined,
  segment: ActorSegment,
): string[] {
  if (segment.kind !== 'speech' || !segment.speaker) return [];
  const character = resolvePresentationSpeaker(presentation, segment.speaker);
  if (!character) return [];
  const candidates = [
    character.expressions?.[segment.expression],
    character.fallbackExpression ? character.expressions?.[character.fallbackExpression] : undefined,
    character.expressions?.['normal'],
    character.portrait,
  ];
  return [...new Set(candidates.filter((id): id is string => Boolean(id)))];
}

export function resolvePresentationSpeaker(
  presentation: WorldPresentation | undefined,
  name: string,
): PresentationCharacter | undefined {
  return findSpeaker(presentation?.characters ?? [], name);
}

function isEmptyValue(value: EngineValue): boolean {
  if (typeof value === 'string') return value.trim().length === 0;
  if (Array.isArray(value)) return value.length === 0;
  if (record(value)) return Object.keys(value).length === 0;
  return false;
}

export function mapDisplayValue(value: EngineValue, variableId: string, presentation: WorldPresentation): string | undefined {
  const valueMap = presentation.stats?.[variableId]?.valueMap;
  const key = typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? String(value) : null;
  const declared = key !== null ? valueMap?.[key] : undefined;
  return declared ?? placeNameOf(presentation, variableId, value);
}

function extractListItems(value: EngineValue, schema: PresentationListSchema): StatItem[] {
  if (!Array.isArray(value)) return [];
  const items: StatItem[] = [];
  for (const entry of value) {
    if (!record(entry)) continue;
    const rawText = entry[schema.textKey];
    const text = typeof rawText === 'string' ? rawText.trim() : rawText !== undefined && rawText !== null ? String(rawText) : '';
    if (!text) continue;
    const item: StatItem = { text };
    if (schema.scoreKey) {
      const rawScore = entry[schema.scoreKey];
      if (typeof rawScore === 'number' && Number.isFinite(rawScore)) {
        if (schema.pendingScore !== undefined && rawScore === schema.pendingScore) {
          item.score = null;
          item.pending = true;
        } else {
          item.score = rawScore;
          if (schema.pendingScore !== undefined) item.pending = false;
        }
      } else {
        item.score = null;
      }
    }
    if (schema.noteKey) {
      const rawNote = entry[schema.noteKey];
      item.note = typeof rawNote === 'string' && rawNote.trim() ? rawNote.trim() : null;
    }
    if (schema.dayKey) {
      const rawDay = entry[schema.dayKey];
      item.day = typeof rawDay === 'number' && Number.isFinite(rawDay) ? rawDay : null;
    }
    items.push(item);
  }
  return items;
}

function defaultDisplay(kind: Stat['kind']): StatDisplay {
  switch (kind) {
    case 'bar': return 'bar';
    case 'number':
    case 'flag': return 'badge';
    default: return 'text';
  }
}

export function buildPresentedStats(
  definition: WorldDefinition,
  variables: Record<string, EngineValue>,
  presentation: WorldPresentation,
): Stat[] {
  const rules = presentation.stats ?? {};
  return definition.variables.filter(variable => !variable.internal).flatMap<Stat>(variable => {
    const value = variables[variable.id];
    if (value === undefined) return [];
    const rule = rules[variable.id];
    if (rule?.tier === 'hidden') return [];
    if (rule?.hideEmpty && isEmptyValue(value)) return [];

    const { id, name, setId } = variable;
    const min = variable.min ?? null;
    const max = variable.max ?? null;
    const group = definition.variableSets?.find(set => set.id === setId)?.name ?? null;
    const kind: Stat['kind'] = Array.isArray(value)
      ? 'list'
      : typeof value === 'number'
        ? (min !== null && max !== null ? 'bar' : 'number')
        : typeof value === 'boolean'
          ? 'flag'
          : 'text';
    const baseValue: Stat['value'] = Array.isArray(value)
      ? value.map(item => typeof item === 'string' ? item : JSON.stringify(item))
      : typeof value === 'object'
        ? JSON.stringify(value)
        : value;

    const tier: StatTier = rule?.tier === 'primary' ? 'primary' : 'detail';
    const display: StatDisplay = rule?.display ?? defaultDisplay(kind);
    const stat: Stat = { id, name, kind, value: baseValue, min, max, group, tier, display };

    const mapped = mapDisplayValue(value, variable.id, presentation);
    if (mapped !== undefined) stat.displayValue = mapped;

    if ((display === 'checklist' || display === 'log') && rule?.list) {
      const items = extractListItems(value, rule.list);
      stat.items = items;
      if (display === 'checklist') {
        const done = items.filter(item => !item.pending).length;
        stat.displayValue = `${done}/${items.length}`;
      } else {
        stat.displayValue = `${items.length}건`;
      }
    }

    if (display === 'tally') {
      const count = typeof value === 'number'
        ? value
        : rule?.countVariable && typeof variables[rule.countVariable] === 'number'
          ? (variables[rule.countVariable] as number)
          : 0;
      const label = rule?.labelVariable && typeof variables[rule.labelVariable] === 'string'
        ? String(variables[rule.labelVariable]).trim()
        : typeof value === 'string'
          ? value.trim()
          : name;
      const maxMarks = rule?.maxMarks ?? null;
      stat.tally = { label, count, max: maxMarks };
      stat.displayValue = maxMarks !== null ? `${count}/${maxMarks}` : `${count}회`;
    }

    return [stat];
  });
}

function shortText(text: string, max = 28): string {
  const clean = text.trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`;
}

function summarizeArrayValue(value: unknown[], rule: PresentationStatRule | undefined): string {
  if (rule?.display === 'checklist' && rule.list) {
    const items = extractListItems(value as EngineValue, rule.list);
    const done = items.filter(item => !item.pending).length;
    return `완료 ${done}/${items.length}`;
  }
  if (rule?.display === 'log' && rule.list) {
    const items = extractListItems(value as EngineValue, rule.list);
    const latest = items.at(-1);
    if (!latest) return '0건';
    const parts: string[] = [`${items.length}건`];
    if (latest.day !== undefined && latest.day !== null) parts.push(`${latest.day}일차`);
    if (latest.score !== undefined && latest.score !== null) parts.push(`${latest.score}점`);
    if (!latest.day && latest.score === undefined) parts.push(shortText(latest.text, 20));
    return parts.join(' · ');
  }
  if (value.length === 0) return '0개';
  return `${value.length}개 (${value.slice(-2).map(itemLabel).join(', ')})`;
}

function itemLabel(item: unknown): string {
  if (typeof item === 'string') return shortText(item, 16);
  if (record(item)) {
    const candidate = item['name'] ?? item['title'] ?? item['task'] ?? item['label'] ?? item['info'] ?? item['victim'];
    if (typeof candidate === 'string' && candidate.trim()) return shortText(candidate, 16);
  }
  return '항목';
}

function summarizeArrayDiff(before: unknown[], after: unknown[], rule: PresentationStatRule | undefined): { from: string; to: string } {
  const from = summarizeArrayValue(before, rule);
  const to = summarizeArrayValue(after, rule);
  if (from !== to) return { from, to };
  const changed = after.filter((item, index) => JSON.stringify(item) !== JSON.stringify(before[index]));
  return { from: `${before.length}개`, to: `${after.length}개 · ${changed.slice(0, 3).map(itemLabel).join(', ')} 바뀜` };
}

function summarizeChecklistDiff(before: unknown[], after: unknown[], schema: PresentationListSchema): { from: string; to: string } {
  const prevItems = extractListItems(before as EngineValue, schema);
  const nextItems = extractListItems(after as EngineValue, schema);
  const prevMap = new Map(prevItems.map(item => [item.text, item]));
  const prevDone = prevItems.filter(item => !item.pending).length;
  const nextDone = nextItems.filter(item => !item.pending).length;
  const from = `완료 ${prevDone}/${prevItems.length}`;
  const changed = nextItems.find(item => {
    const old = prevMap.get(item.text);
    return !old || old.score !== item.score || old.pending !== item.pending;
  });
  if (!changed) return { from, to: `완료 ${nextDone}/${nextItems.length}` };
  const old = prevMap.get(changed.text);
  if (!old) return { from, to: `완료 ${nextDone}/${nextItems.length} · +${shortText(changed.text, 22)}` };
  if (changed.score !== undefined && changed.score !== null) {
    return { from, to: `완료 ${nextDone}/${nextItems.length} · ${shortText(changed.text, 20)} (${changed.score}점)` };
  }
  return { from, to: `완료 ${nextDone}/${nextItems.length} · ${shortText(changed.text, 22)}` };
}

function summarizeObjectDiff(before: Record<string, unknown>, after: Record<string, unknown>): { from: string; to: string } {
  const from = `${Object.keys(before).length}개`;
  const count = `${Object.keys(after).length}개`;
  const changed = Object.keys(after).find(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
  if (changed === undefined) return { from, to: count };
  const value = after[changed];
  return { from, to: `${count} · ${shortText(typeof value === 'string' ? value : JSON.stringify(value), 22)}` };
}

export function formatPresentedChange(
  variable: Variable,
  before: EngineValue,
  after: EngineValue,
  presentation: WorldPresentation,
): StatChange | null {
  const rule = presentation.stats?.[variable.id];
  if (rule?.tier === 'hidden') return null;
  if (Array.isArray(before) || Array.isArray(after)) {
    const prevArr = Array.isArray(before) ? before : [];
    const nextArr = Array.isArray(after) ? after : [];
    if (rule?.display === 'checklist' && rule.list) {
      const diff = summarizeChecklistDiff(prevArr, nextArr, rule.list);
      return { id: variable.id, name: variable.name, from: diff.from, to: diff.to };
    }
    return { id: variable.id, name: variable.name, ...summarizeArrayDiff(prevArr, nextArr, rule) };
  }
  if (record(before) && record(after)) {
    return { id: variable.id, name: variable.name, ...summarizeObjectDiff(before, after) };
  }
  const formatScalar = (val: EngineValue): string => {
    const mapped = mapDisplayValue(val, variable.id, presentation);
    if (mapped !== undefined) return mapped;
    if (typeof val === 'string') return shortText(variable.id === DEAD_NAMES_ID ? listedNames(val) : val, 40);
    if (typeof val === 'number' || typeof val === 'boolean') return String(val);
    return shortText(JSON.stringify(val), 40);
  };
  return {
    id: variable.id,
    name: variable.name,
    from: formatScalar(before),
    to: formatScalar(after),
  };
}

export function buildLocationPromptLine(
  definition: WorldDefinition,
  state: GameState,
  presentation: WorldPresentation | undefined,
): string | null {
  const locations = presentation?.locations;
  if (!locations || !locations.items.length) return null;
  const list = locations.items.map(item => `${item.id}(${item.name})`).join(', ');
  if (!locations.variable) {
    return `장소가 바뀌면 답 JSON의 location에 다음 ID 중 하나를 적고, 그대로면 null로 두세요: ${list}`;
  }
  const variable = definition.variables.find(item => item.id === locations.variable);
  if (variable && isAiWritable(variable, state, definition.worldbooks)) {
    return `장소를 옮기는 장면을 쓰면 같은 답의 directives에 ${variable.id} 변수 지시문을 함께 내세요. 등록된 장소: ${list}`;
  }
  return `현재 장소는 시스템이 관리하므로 location은 null로 두세요. 등록된 장소: ${list}`;
}
