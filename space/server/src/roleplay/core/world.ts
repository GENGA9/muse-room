import type { WorldSummary } from '../contract';
import { PromptBuilder, worldDefinitionSchema } from '../vendor/yumina-engine/engine.js';
import type {
  Condition, Effect, EngineValue, Entry, Reaction, ReactionEffect, ReactionMatch, Variable, WorldDefinition,
} from '../vendor/yumina-engine/engine.js';
import { MAX_TEXT, record, safeCover, safeJson, safeKey } from './data';
import { parseLayout } from './layout';
import { coverArtOf, parsePresentation } from './presentation';
import type { WorldPresentation } from './presentation';
import { isRendererOnlyEntry, splitGreetingParagraphs, stripEntryAssets } from './sanitize';
import { parseChoices, parseSegments } from './reply';
import type { ActorSegment } from './reply';
import { fitPlay } from './play';
import { parseStartForm, parseStartLook, publicStartForm } from './start-form';

export type { WorldDefinition } from '../vendor/yumina-engine/engine.js';

export interface Opening {
  id: string;
  title: string;
  segments: ActorSegment[];
  choices: string[];
  initialValues: Record<string, EngineValue>;
}

export interface RoleplayWorld {
  definition: WorldDefinition;
  cover: string | null;
  tags: string[];
  openings: Opening[];
  presentation?: WorldPresentation;
  warnings?: string[];
}

const promptBuilder = new PromptBuilder();
const MATCH_OPERATORS = new Set<ReactionMatch['operator']>(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'contains', 'every']);
const EFFECT_OPERATIONS = new Set<Effect['operation']>([
  'set', 'add', 'subtract', 'multiply', 'toggle', 'append', 'merge', 'push', 'delete',
]);
const DIRECTIVE_POSITIONS = new Set(['top', 'before_char', 'after_char', 'bottom', 'auto']);

export type BoundedVariable = Variable & { maxItems?: number };

export function fieldId(key: string): boolean {
  return safeKey(key) && /^[\p{L}\p{N}_-]{1,100}$/u.test(key) && !key.startsWith('__');
}

export function validValue(variable: Variable, value: unknown): boolean {
  switch (variable.type) {
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) &&
        value >= (variable.min ?? -Infinity) && value <= (variable.max ?? Infinity);
    case 'string':
      return typeof value === 'string' && value.length <= MAX_TEXT &&
        (!variable.options?.length || variable.options.includes(value));
    case 'boolean':
      return typeof value === 'boolean';
    case 'json':
      return value !== null && value !== undefined && safeJson(value) &&
        JSON.stringify(value).length <= 16_000 && (typeof value !== 'string' || !/^\s*[{[]/.test(value));
  }
}

function uniqueIds(items: { id: string }[], max: number): void {
  const ids = new Set(items.map(item => item.id));
  if (items.length > max || ids.size !== items.length || [...ids].some(id => !fieldId(id))) {
    throw new Error('세계의 항목 ID가 중복되었거나 허용 범위를 벗어났습니다.');
  }
}

function safeKeywords(keywords: string[] = []): void {
  if (keywords.length > 80 || keywords.some(word => word.length > 160 || /^\s*\/.+\/[a-z]*\s*$/i.test(word))) {
    throw new Error('로어와 규칙 키워드는 짧은 일반 문자열이어야 합니다.');
  }
}

export function makeEntry(id: string, name: string, role: Entry['role'], content: string,
  settings: Partial<Entry> = {}): Entry {
  return {
    id, name, role, content, section: 'system-presets', alwaysSend: true,
    keywords: [], conditions: [], conditionLogic: 'all', enabled: true, position: 0, ...settings,
  };
}

function openingValues(definition: WorldDefinition, values: Record<string, number | string | boolean>): Record<string, EngineValue> {
  for (const [id, value] of Object.entries(values)) {
    const variable = definition.variables.find(item => item.id === id);
    if (!variable || !validValue(variable, value)) throw new Error(`시작 상태가 잘못되었습니다 (${id}).`);
  }
  return values;
}

function collectRawWarnings(raw: Record<string, unknown>, warnings: string[]): void {
  const hasCustomUi = (Array.isArray(raw['customUI']) && raw['customUI'].length > 0) ||
    (Array.isArray(raw['customComponents']) && raw['customComponents'].length > 0) ||
    (Array.isArray(raw['components']) && raw['components'].length > 0) ||
    (Array.isArray(raw['loreUiBindings']) && raw['loreUiBindings'].length > 0) ||
    record(raw['uiBlueprint']) ||
    record(raw['rootComponent']);
  if (hasCustomUi) {
    warnings.push('카드에 포함된 사용자 정의 UI/TSX 코드는 실행하지 않고 제외했습니다.');
  }
  if (Array.isArray(raw['audioTracks']) && raw['audioTracks'].length > 0) {
    const assetCount = raw['audioTracks'].filter(track =>
      record(track) && typeof track['url'] === 'string' && track['url'].startsWith('@asset:')).length;
    warnings.push(assetCount > 0
      ? `오디오 트랙 ${raw['audioTracks'].length}개(@asset ${assetCount}개 포함)는 지원하지 않아 없는 것으로 처리했습니다.`
      : `오디오 트랙 ${raw['audioTracks'].length}개는 지원하지 않아 제외했습니다.`);
  }
  const hasMediaLists = (Array.isArray(raw['sceneImages']) && raw['sceneImages'].length > 0) ||
    (Array.isArray(raw['backgrounds']) && raw['backgrounds'].length > 0);
  if (hasMediaLists) {
    warnings.push('카드에 포함된 배경·장면 이미지 참조는 지원하지 않아 제외했습니다.');
  }
  if (typeof raw['avatar'] === 'string' && raw['avatar'].trim() && safeCover(raw['avatar']) === null) {
    warnings.push('카드의 표지 이미지 주소(@asset 또는 외부 주소)는 불러오지 않고 제외했습니다.');
  }
  if (Array.isArray(raw['entries']) && raw['entries'].some(item =>
    record(item) && typeof item['portrait'] === 'string' && item['portrait'].trim().length > 0)) {
    warnings.push('항목에 포함된 @asset·외부 인물 이미지 참조는 불러오지 않고 제외했습니다.');
  }
}

function parseCondition(value: unknown, variableIds: ReadonlySet<string>): Condition | null {
  if (!record(value) || typeof value['variableId'] !== 'string' || typeof value['operator'] !== 'string') return null;
  if (!variableIds.has(value['variableId']) || !safeJson(value['value'])) return null;
  if (value['value'] === undefined || value['value'] === null) return null;
  return {
    variableId: value['variableId'],
    operator: value['operator'],
    value: value['value'] as EngineValue,
  };
}

function parseReactionWhen(value: unknown): Reaction['when'] | null {
  if (!record(value) || typeof value['eventType'] !== 'string' || !value['eventType'].trim()) return null;
  const eventType = value['eventType'].trim();
  if (eventType === 'action:fired' || eventType.startsWith('ui:') || eventType.startsWith('module:')) return null;
  const rawMatch = value['match'];
  if (rawMatch === undefined) return { eventType };
  if (!record(rawMatch)) return null;
  const match: Record<string, ReactionMatch> = {};
  for (const [key, item] of Object.entries(rawMatch)) {
    if (!safeKey(key) || !record(item) || typeof item['operator'] !== 'string') return null;
    if (!MATCH_OPERATORS.has(item['operator'] as ReactionMatch['operator'])) return null;
    const val = item['value'];
    if (typeof val !== 'string' && typeof val !== 'number' && typeof val !== 'boolean') return null;
    match[key] = { operator: item['operator'] as ReactionMatch['operator'], value: val };
  }
  return { eventType, match };
}

function parseReactionEffect(
  value: unknown,
  label: string,
  ids: {
    variables: ReadonlySet<string>;
    entries: ReadonlySet<string>;
    rules: ReadonlySet<string>;
    worldbooks: ReadonlySet<string>;
  },
  warnings: string[],
): ReactionEffect | null {
  if (!record(value) || typeof value['type'] !== 'string') {
    warnings.push(`반응 '${label}'의 알 수 없는 효과를 제외했습니다.`);
    return null;
  }
  if (value['type'] === 'set') {
    const path = value['path'];
    if (typeof path !== 'string' || !path.trim()) {
      warnings.push(`반응 '${label}'의 잘못된 대상 경로를 제외했습니다.`);
      return null;
    }
    if (path.startsWith('@audio.')) {
      warnings.push(`반응 '${label}'의 오디오 효과(${path})는 지원하지 않아 제외했습니다.`);
      return null;
    }
    if (path.startsWith('@prompt.directive.')) {
      const directiveId = path.slice(18);
      const val = value['value'];
      if (!fieldId(directiveId)) {
        warnings.push(`반응 '${label}'의 잘못된 지시문 ID(${directiveId})를 제외했습니다.`);
        return null;
      }
      if (val === false || typeof val === 'string') {
        return { type: 'set', path, value: val };
      }
      if (record(val) && typeof val['content'] === 'string') {
        const position = typeof val['position'] === 'string' && DIRECTIVE_POSITIONS.has(val['position'])
          ? val['position'] : 'auto';
        const directive: Record<string, unknown> = {
          content: val['content'],
          position,
          persistent: val['persistent'] !== false,
        };
        if (typeof val['duration'] === 'number' && Number.isInteger(val['duration']) && val['duration'] > 0) {
          directive['duration'] = val['duration'];
        }
        return { type: 'set', path, value: directive };
      }
      warnings.push(`반응 '${label}'의 잘못된 지시문 효과를 제외했습니다.`);
      return null;
    }
    if (path === '@prompt.context' || path === '@ai.context' || path === '@ui.notification') {
      if (typeof value['value'] !== 'string' || !value['value'].trim()) {
        warnings.push(`반응 '${label}'의 비어 있는 ${path} 효과를 제외했습니다.`);
        return null;
      }
      return { type: 'set', path, value: value['value'] };
    }
    if (path.startsWith('@prompt.entry.')) {
      const entryId = path.slice(14);
      if (!ids.entries.has(entryId) || typeof value['value'] !== 'boolean') {
        warnings.push(`반응 '${label}'의 알 수 없는 항목 전환(${entryId})을 제외했습니다.`);
        return null;
      }
      return { type: 'set', path, value: value['value'] };
    }
    if (path.startsWith('@vars.enabled.')) {
      const varId = path.slice(14);
      if (!ids.variables.has(varId) || typeof value['value'] !== 'boolean') {
        warnings.push(`반응 '${label}'의 알 수 없는 변수 전환(${varId})을 제외했습니다.`);
        return null;
      }
      return { type: 'set', path, value: value['value'] };
    }
    if (path.startsWith('@worldbooks.on.')) {
      const bookId = path.slice(15);
      if (!ids.worldbooks.has(bookId) || typeof value['value'] !== 'boolean') {
        warnings.push(`반응 '${label}'의 알 수 없는 월드북 전환(${bookId})을 제외했습니다.`);
        return null;
      }
      return { type: 'set', path, value: value['value'] };
    }
    if (path.startsWith('@rules.disabled.')) {
      const ruleId = path.slice(16);
      if (!ids.rules.has(ruleId) || typeof value['value'] !== 'boolean') {
        warnings.push(`반응 '${label}'의 알 수 없는 규칙 전환(${ruleId})을 제외했습니다.`);
        return null;
      }
      return { type: 'set', path, value: value['value'] };
    }
    if (path.startsWith('@')) {
      warnings.push(`반응 '${label}'의 미지원 시스템 경로(${path})를 제외했습니다.`);
      return null;
    }
    if (!ids.variables.has(path)) {
      warnings.push(`반응 '${label}'의 알 수 없는 변수(${path}) 효과를 제외했습니다.`);
      return null;
    }
    const op = value['operation'];
    if (op !== undefined && (typeof op !== 'string' || !EFFECT_OPERATIONS.has(op as Effect['operation']))) {
      warnings.push(`반응 '${label}'의 미지원 연산(${String(op)})을 제외했습니다.`);
      return null;
    }
    if (value['valueRandom'] !== undefined) {
      warnings.push(`반응 '${label}'의 무작위 값 생성(valueRandom)은 지원하지 않아 제외했습니다.`);
      return null;
    }
    const valueRef = value['valueRef'];
    if (valueRef !== undefined && (typeof valueRef !== 'string' || !ids.variables.has(valueRef))) {
      warnings.push(`반응 '${label}'의 알 수 없는 참조 변수(${String(valueRef)})를 제외했습니다.`);
      return null;
    }
    if (value['value'] === undefined || value['value'] === null || !safeJson(value['value'])) {
      warnings.push(`반응 '${label}'의 잘못된 변수 값을 제외했습니다.`);
      return null;
    }
    return {
      type: 'set',
      path,
      value: value['value'] as EngineValue,
      ...(op !== undefined ? { operation: op as Effect['operation'] } : {}),
      ...(valueRef !== undefined ? { valueRef } : {}),
    };
  }
  if (value['type'] === 'emit') {
    const event = value['event'];
    if (!record(event) || typeof event['type'] !== 'string' || !event['type'].trim() || !safeJson(event)) {
      warnings.push(`반응 '${label}'의 잘못된 emit 이벤트를 제외했습니다.`);
      return null;
    }
    const eventType = event['type'];
    if (eventType === 'audio:play' || eventType.startsWith('audio:')) {
      warnings.push(`반응 '${label}'의 오디오 이벤트(${eventType})는 지원하지 않아 제외했습니다.`);
      return null;
    }
    if (eventType === 'ui:moment' || (eventType.startsWith('ui:') && eventType !== 'ui:notification')) {
      warnings.push(`반응 '${label}'의 UI 전용 이벤트(${eventType})는 지원하지 않아 제외했습니다.`);
      return null;
    }
    if ((eventType === 'ui:notification' || eventType === 'ai:context') && typeof event['message'] !== 'string') {
      warnings.push(`반응 '${label}'의 메시지 없는 ${eventType} 이벤트를 제외했습니다.`);
      return null;
    }
    return { type: 'emit', event: event as { type: string; [key: string]: unknown } };
  }
  warnings.push(`반응 '${label}'의 미지원 효과(${value['type']})를 제외했습니다.`);
  return null;
}

function normalizeReactions(rawReactions: unknown, definition: WorldDefinition, warnings: string[]): Reaction[] {
  if (!Array.isArray(rawReactions) || rawReactions.length === 0) return [];
  const variableIds = new Set(definition.variables.map(item => item.id));
  const entryIds = new Set(definition.entries.map(item => item.id));
  const worldbookIds = new Set((definition.worldbooks ?? []).map(item => item.id));
  const reactionIds = new Set(
    rawReactions.flatMap(item => record(item) && typeof item['id'] === 'string' && fieldId(item['id']) ? [item['id']] : []),
  );
  const ruleIds = new Set([...definition.rules.map(item => item.id), ...reactionIds]);
  const ids = { variables: variableIds, entries: entryIds, rules: ruleIds, worldbooks: worldbookIds };
  const kept: Reaction[] = [];

  for (const raw of rawReactions.slice(0, 200)) {
    if (!record(raw) || typeof raw['id'] !== 'string' || !fieldId(raw['id']) ||
        typeof raw['name'] !== 'string' || !raw['name'].trim()) {
      warnings.push('ID 또는 이름이 올바르지 않은 반응 하나를 제외했습니다.');
      continue;
    }
    const label = raw['name'].trim();
    if (raw['custom'] === true || (typeof raw['code'] === 'string' && raw['code'].trim().length > 0)) {
      warnings.push(`반응 '${label}'의 사용자 정의 코드(code)는 보안상 실행하지 않고 제외했습니다.`);
      continue;
    }
    const when = parseReactionWhen(raw['when']);
    if (!when) {
      const eventName = record(raw['when']) && typeof raw['when']['eventType'] === 'string'
        ? raw['when']['eventType'] : 'unknown';
      warnings.push(`반응 '${label}'의 이벤트(${eventName})는 지원하지 않아 제외했습니다.`);
      continue;
    }
    if (raw['targets'] !== undefined &&
        ((Array.isArray(raw['targets']) && raw['targets'].length > 0) ||
          (typeof raw['targets'] === 'string' && raw['targets'].trim().length > 0) ||
          (record(raw['targets']) && Object.keys(raw['targets']).length > 0))) {
      warnings.push(`반응 '${label}'의 대상 지정(targets)은 단일 연기자 환경에서 지원하지 않아 제외했습니다.`);
    }
    const rawConditions = Array.isArray(raw['conditions']) ? raw['conditions'] : [];
    const conditions: Condition[] = [];
    let badCondition = false;
    for (const item of rawConditions) {
      const parsed = parseCondition(item, variableIds);
      if (!parsed) {
        badCondition = true;
        break;
      }
      conditions.push(parsed);
    }
    if (badCondition) {
      warnings.push(`반응 '${label}'의 조건이 알 수 없는 변수를 참조해 제외했습니다.`);
      continue;
    }
    const rawStops = Array.isArray(raw['stopConditions']) ? raw['stopConditions'] : [];
    const stopConditions: Condition[] = [];
    for (const item of rawStops) {
      const parsed = parseCondition(item, variableIds);
      if (parsed) stopConditions.push(parsed);
    }
    const rawThen = Array.isArray(raw['then']) ? raw['then'].slice(0, 32) : [];
    const thenEffects: ReactionEffect[] = [];
    for (const item of rawThen) {
      const effect = parseReactionEffect(item, label, ids, warnings);
      if (effect) thenEffects.push(effect);
    }
    if (rawThen.length > 0 && thenEffects.length === 0) continue;

    const reaction: Reaction = {
      id: raw['id'],
      name: label,
      when,
      conditions,
      conditionLogic: raw['conditionLogic'] === 'any' ? 'any' : 'all',
      then: thenEffects,
      priority: typeof raw['priority'] === 'number' && Number.isInteger(raw['priority']) ? raw['priority'] : 0,
      enabled: raw['enabled'] !== false,
      ...(typeof raw['description'] === 'string' ? { description: raw['description'] } : {}),
      ...(typeof raw['worldbookId'] === 'string' && worldbookIds.has(raw['worldbookId'])
        ? { worldbookId: raw['worldbookId'] } : {}),
      ...(stopConditions.length ? { stopConditions } : {}),
      ...(typeof raw['cooldownTurns'] === 'number' && Number.isInteger(raw['cooldownTurns']) && raw['cooldownTurns'] >= 0
        ? { cooldownTurns: raw['cooldownTurns'] } : {}),
      ...(typeof raw['maxFireCount'] === 'number' && Number.isInteger(raw['maxFireCount']) && raw['maxFireCount'] >= 1
        ? { maxFireCount: raw['maxFireCount'] } : {}),
      ...(typeof raw['chance'] === 'number' && Number.isFinite(raw['chance']) && raw['chance'] >= 0 && raw['chance'] <= 100
        ? { chance: raw['chance'] } : {}),
      ...(typeof raw['maxChainDepth'] === 'number' && Number.isInteger(raw['maxChainDepth']) &&
        raw['maxChainDepth'] >= 1 && raw['maxChainDepth'] <= 20
        ? { maxChainDepth: raw['maxChainDepth'] } : {}),
    };
    kept.push(reaction);
  }
  uniqueIds(kept, 200);
  return kept;
}

function applyListLimits(rawVariables: unknown, variables: BoundedVariable[]): void {
  if (!Array.isArray(rawVariables)) return;
  for (const raw of rawVariables) {
    if (!record(raw) || raw['maxItems'] === undefined) continue;
    const variable = variables.find(item => item.id === raw['id']);
    const limit = raw['maxItems'];
    if (!variable || variable.type !== 'json' || !Array.isArray(variable.defaultValue) ||
        typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1) {
      throw new Error(`목록 길이 상한이 잘못되었습니다 (${String(raw['id'])}).`);
    }
    variable.maxItems = limit;
  }
}

function declaredOpenings(value: unknown, greetingIds: ReadonlySet<string>) {
  if (value === undefined) return [];
  const invalid = () => new Error('시작 장면 선언이 올바르지 않습니다.');
  if (!Array.isArray(value)) throw invalid();
  const seen = new Set<string>();
  return value.map(item => {
    if (!record(item) || typeof item['id'] !== 'string' || !greetingIds.has(item['id']) || seen.has(item['id'])) {
      throw invalid();
    }
    seen.add(item['id']);
    return { id: item['id'], segments: item['segments'], choices: item['choices'] };
  });
}

const SCREEN_KEYS = ['layout', 'start', 'startLook', 'play'] as const;

function withScreen(
  presentation: WorldPresentation | undefined,
  raw: unknown,
  definition: WorldDefinition,
  warnings: string[],
): WorldPresentation | undefined {
  if (!record(raw) || SCREEN_KEYS.every(key => raw[key] === undefined)) return presentation;
  const layout = raw['layout'] === undefined ? undefined : parseLayout(raw['layout'], definition, presentation);
  const start = raw['start'] === undefined ? undefined : parseStartForm(raw['start'], definition, validValue);
  if (raw['layout'] !== undefined && !layout) warnings.push('카드의 화면 구성 선언을 읽지 못해 기본 화면으로 엽니다.');
  if (raw['start'] !== undefined && !start) warnings.push('카드의 시작 양식 선언을 읽지 못해 양식 없이 시작합니다.');
  const startLook = raw['startLook'] === undefined ? undefined : parseStartLook(raw['startLook'], start);
  const play = raw['play'] === undefined ? undefined : fitPlay(raw['play'], definition, layout);
  if (raw['startLook'] !== undefined && !startLook) warnings.push('카드의 시작 양식 꾸밈 선언을 읽지 못해 기본 모양으로 보여 줍니다.');
  if (raw['play'] !== undefined && !play) warnings.push('카드의 직접 쓰기 선언을 읽지 못해 쓰기 단추 없이 엽니다.');
  return {
    ...presentation, ...(layout ? { layout } : {}), ...(start ? { start } : {}), ...(startLook ? { startLook } : {}), ...(play ? { play } : {}),
  };
}

export function validateWorld(value: unknown, extras: {
  tags?: string[];
  cover?: string | null;
  openings?: readonly { id: string; segments: unknown; choices: unknown }[];
  presentation?: WorldPresentation;
  warnings?: string[];
} = {}): RoleplayWorld {
  if (!record(value) || !safeJson(value)) throw new Error('세계는 올바른 JSON 객체여야 합니다.');
  const warnings: string[] = [...(extras.warnings ?? [])];
  collectRawWarnings(value, warnings);

  const parsed = worldDefinitionSchema.safeParse({ description: '', author: '', ...value });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error(`세계 형식 오류 (${issue?.path.join('.') ?? 'world'}). ${issue?.message ?? ''}`);
  }
  const definition = parsed.data;
  if (definition.name.length > 160 || !definition.name.trim() || !fieldId(definition.id)) {
    throw new Error('세계의 이름 또는 ID가 올바르지 않습니다.');
  }
  const legacyEntries = definition.lorebookEntries ?? [];
  for (const entry of legacyEntries) {
    if (!definition.entries.some(existing => existing.id === entry.id)) {
      definition.entries.push(makeEntry(entry.id, entry.name, entry.type, entry.content, {
        enabled: entry.enabled, alwaysSend: entry.alwaysSend, keywords: entry.keywords,
        conditions: entry.conditions, conditionLogic: entry.conditionLogic,
      }));
    }
  }
  delete definition.lorebookEntries;
  for (const character of definition.characters ?? []) {
    if (!definition.entries.some(entry => entry.role === 'character' && entry.id === character.id)) {
      definition.entries.push(makeEntry(character.id, character.name, 'character',
        [character.name, character.description, character.systemPrompt].filter(Boolean).join('\n')));
    }
    for (const variable of character.variables) {
      if (!definition.variables.some(existing => existing.id === variable.id)) definition.variables.push(variable);
    }
  }
  delete definition.characters;

  let strippedEntryAssets = false;
  definition.entries = definition.entries.filter(entry => {
    if (entry.role !== 'greeting' && isRendererOnlyEntry(entry)) {
      warnings.push(`화면 렌더러 전용 지시 항목 '${entry.name}'을 제외했습니다.`);
      return false;
    }
    if (entry.role !== 'greeting') {
      const cleaned = stripEntryAssets(entry.content);
      if (cleaned.removedAssets) {
        strippedEntryAssets = true;
        entry.content = cleaned.text;
      }
    }
    return true;
  });
  if (strippedEntryAssets) {
    warnings.push('항목 본문의 @asset·외부 이미지·오디오 지시를 제외했습니다.');
  }

  if (!promptBuilder.buildGreetingEntries(definition).length) {
    definition.entries.push(makeEntry('muse-opening', '시작', 'greeting',
      definition.settings.greeting?.trim() || '이야기가 시작됩니다.'));
  }
  uniqueIds(definition.entries, 500);
  uniqueIds(definition.variables, 100);
  applyListLimits(value['variables'], definition.variables);
  uniqueIds(definition.rules, 100);
  uniqueIds(definition.variableSets ?? [], 40);
  uniqueIds(definition.worldbooks ?? [], 100);
  for (const book of definition.worldbooks ?? []) {
    safeKeywords(book.activation.keywords);
    safeKeywords(book.activation.leaveKeywords);
  }
  for (const variable of definition.variables) {
    if (!validValue(variable, variable.defaultValue)) throw new Error(`초깃값이 잘못되었습니다 (${variable.id}).`);
  }
  for (const entry of definition.entries) {
    safeKeywords(entry.keywords);
    safeKeywords(entry.secondaryKeywords);
  }
  for (const rule of definition.rules) {
    safeKeywords(rule.trigger.keywords);
    safeKeywords(rule.trigger.secondaryKeywords);
    if (rule.actions.some(action => action.type === 'play-audio')) {
      rule.actions = rule.actions.filter(action => action.type !== 'play-audio');
      warnings.push(`규칙 '${rule.name}'의 오디오 재생 효과는 지원하지 않아 제외했습니다.`);
    }
    if (rule.actions.length > 32 || rule.actions.some(action => {
      if (action.type === 'modify-variable') return !definition.variables.some(variable => variable.id === action.variableId);
      if (action.type === 'toggle-rule') return !definition.rules.some(item => item.id === action.ruleId);
      if (action.type === 'toggle-entry') return !definition.entries.some(item => item.id === action.entryId);
      return false;
    })) {
      throw new Error(`규칙의 변경 대상이 잘못되었습니다 (${rule.id}).`);
    }
  }

  const reactions = normalizeReactions(value['reactions'], definition, warnings);
  if (reactions.length > 0) definition.reactions = reactions;

  const greetings = promptBuilder.buildGreetingEntries(definition);
  const greetingIds = new Set(greetings.map(entry => entry.id));
  const declared = declaredOpenings(value['openings'], greetingIds);
  const rawPresentation = extras.presentation ?? value['presentation'];
  const presentation = withScreen(parsePresentation(rawPresentation, {
    variables: new Set(definition.variables.map(variable => variable.id)),
    greetings: greetingIds,
  }), rawPresentation, definition, warnings);
  const openings = greetings.map(entry => {
    const custom = (extras.openings ?? declared).find(opening => opening.id === entry.id);
    const defaultSegments = splitGreetingParagraphs(entry.content, MAX_TEXT).map(display => ({
      kind: 'narration' as const,
      speaker: null,
      display,
      expression: 'normal',
      motion: null,
      voice: null,
    }));
    return {
      id: entry.id,
      title: entry.name,
      segments: parseSegments(custom?.segments ?? defaultSegments),
      choices: parseChoices(custom?.choices ?? []),
      initialValues: openingValues(definition, entry.initialVariables ?? {}),
    };
  });

  const uniqueWarnings = [...new Set(warnings)];
  return {
    definition,
    openings,
    cover: safeCover(extras.cover ?? definition.avatar),
    tags: (extras.tags ?? definition.customTags ?? []).filter(tag => tag.trim().length > 0)
      .slice(0, 30).map(tag => tag.slice(0, 60)),
    ...(presentation !== undefined ? { presentation } : {}),
    ...(uniqueWarnings.length ? { warnings: uniqueWarnings } : {}),
  };
}

export function summarizeWorld(world: RoleplayWorld): WorldSummary {
  const author = world.definition.author.trim();
  const coverArt = coverArtOf(world.presentation);
  const start = world.presentation?.start;
  return {
    id: world.definition.id,
    name: world.definition.name,
    description: world.definition.description,
    ...(author ? { author } : {}),
    tags: [...world.tags],
    cover: world.cover,
    ...(coverArt ? { coverArt } : {}),
    greetings: world.openings.map(({ id, title }) => ({ id, title })),
    ...(start ? { startForm: publicStartForm(start, world.presentation?.startLook) } : {}),
    ...(world.warnings?.length ? { warnings: [...world.warnings] } : {}),
  };
}
