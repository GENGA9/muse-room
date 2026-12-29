import { LorebookMatcher, PromptBuilder, GameStateManager, filterEntriesByActiveWorldbooks, isAiReadable } from '../vendor/yumina-engine/engine.js';
import type { Entry, EngineValue, PromptMessage, PromptRole, VariableChange, WorldDefinition } from '../vendor/yumina-engine/engine.js';
import { countRulesToTell } from './auto-values';
import { tellsBackgroundDeaths } from './background-deaths';
import { withWorldbookSwitches } from './engine';
import type { CardHistory } from './fingerprint';
import { buildLocationPromptLine } from './presentation';
import { appearanceHints, deathFacts, entriesForLiving, quote } from './prompt-facts';
import { closingGuide, openingGuide, type GuideInput } from './prompt-guide';
import { rawVariables } from './raw-values';
import { expandMacros, type MacroContext } from './sanitize';
import { engineState, labelsOf, lastTurn, screenOf } from './session';
import type { RoleplaySession, SavedTurn } from './session';
import { storyClock, tellsTime, timeFacts } from './story-time';
import { survivalState } from './survival';
import { tallyRulesToTell } from './tally-rules';
import type { RoleplayWorld } from './world';

export const DEFAULT_PROMPT_MAX_CHARS = 60_000;

const DEFAULT_MAX_CONTEXT = 200_000;
const DEFAULT_SCAN_DEPTH = 2;
const DEFAULT_ENTRY_DEPTH = 4;
const RECENT_SCENE_CHARS = 12_000;
const RECENT_SCENES = 4;
const EXCERPT_LIMITS = [600, 300, 150, 60, 24];
const LAST_SCENE_LIMITS = [12_000, 6_000, 3_000];
const VALUE_LIMITS = [2_000, 400, 100];
const STORY_TAGS = ['이야기', '규칙', '예시', '주인공', '플레이어', '장면', '줄거리', '현재 상태', '사망 기록', '시간 기록', '그림의 생김새'];
const ACTIVE_TAGS = ['script', 'iframe', 'object', 'embed'];

const RESERVED_TAG = new RegExp(`<(?=\\s*/?\\s*(?:${[...STORY_TAGS.map(tag => tag.replace(' ', '\\s*')), ...ACTIVE_TAGS].join('|')}))`, 'giu');

const builder = new PromptBuilder();
const matcher = new LorebookMatcher();

export interface PromptOptions {
  maxChars?: number;
  submitInstruction?: string;
  latestWorlds?: readonly RoleplayWorld[] | undefined;
  cardHistory?: CardHistory | undefined;
}

export interface PromptGuide {
  kind: 'context' | 'directive';
  source: string;
  text: string;
  isIncluded: boolean;
}

export interface PromptReport {
  maxChars: number;
  chars: number;
  omitted: { id: string; name: string }[];
  storyRules: { id: string; name: string; tells: ('time' | 'deaths' | 'roster')[]; isIncluded: boolean }[];
  guides: PromptGuide[];
  scenes: { whole: number; excerpted: number };
  hasTimeCheck: boolean;
  hasDeathCheck: boolean;
  hasCutValues: boolean;
  hasOmittedAppearances: boolean;
  asksForSummary: boolean;
}

export interface ActorPrompt {
  prompt: string;
  report(): PromptReport;
}

interface StoryMessage extends PromptMessage {
  kind: 'card' | 'example' | 'mark' | 'state' | 'scene' | 'player' | 'summary' | 'fact';
  tag?: string;
  turnId?: number;
  isExcerpt?: boolean;
}

interface Cut {
  excerpts: ReadonlyMap<number, number>;
  dropped: ReadonlySet<string>;
  valueChars: number;
  hasAppearances: boolean;
}

const WITHOUT_JUDGE = { continuity: { enabled: false } };

const WHOLE: Cut = { excerpts: new Map(), dropped: new Set(), valueChars: Infinity, hasAppearances: true };

function sceneText(turn: SavedTurn): string {
  return turn.segments.map(({ kind, speaker, display }) =>
    kind === 'speech' && speaker ? `${speaker}: ${display}` : display).join('\n');
}

function historyTexts(turns: readonly SavedTurn[]): string[] {
  return turns.flatMap(turn => [...(turn.playerText === null ? [] : [turn.playerText]), sceneText(turn)]);
}

function excerpt(text: string, limit: number | undefined): string {
  const letters = Array.from(text);
  if (limit === undefined || letters.length <= limit) return text;
  const head = Math.ceil(limit * 0.6);
  return `${letters.slice(0, head).join('')} … ${letters.slice(letters.length - (limit - head)).join('')}`;
}

function withoutTags(value: unknown): unknown {
  if (typeof value === 'string') return value.replace(/</g, '＜').replace(/>/g, '＞');
  if (Array.isArray(value)) return value.map(withoutTags);
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [withoutTags(key), withoutTags(item)]));
  }
  return value;
}

function shownValue(value: EngineValue, limit: number): EngineValue {
  const safe = withoutTags(value) as EngineValue;
  const text = typeof safe === 'string' ? safe : JSON.stringify(safe);
  if (text.length > limit) return `${JSON.stringify(excerpt(text, limit))} (${text.length}자 가운데 일부)`;
  return typeof safe === 'string' && /[\r\n\u2028\u2029]/u.test(safe) ? JSON.stringify(safe) : safe;
}

function shownValues(variables: Record<string, EngineValue>, limit: number): Record<string, EngineValue> {
  return Object.fromEntries(Object.entries(variables).map(([id, value]) => [id, shownValue(value, limit)]));
}

function lastTurnChanges(session: RoleplaySession, labels: RoleplayWorld['presentation']): VariableChange[] {
  const [before, after] = session.turns.slice(-2).map(turn =>
    rawVariables(session.world.definition, turn.checkpoint.variables, labels, session.playerName));
  if (!before || !after) return [];
  return Object.entries(after).flatMap(([variableId, newValue]) => {
    const oldValue = before[variableId];
    return oldValue === undefined || JSON.stringify(oldValue) === JSON.stringify(newValue) ? []
      : [{ variableId, oldValue: shownValue(oldValue, Infinity), newValue: shownValue(newValue, Infinity) }];
  });
}

function withAllowedValues(definition: WorldDefinition): WorldDefinition {
  return {
    ...definition, ...WITHOUT_JUDGE, entries: [],
    variables: definition.variables.map(variable => {
      const rules = variable.behaviorRules || variable.updateHints || '';
      const unlisted = variable.options?.filter(option => option.trim() && !rules.includes(option)) ?? [];
      return unlisted.length ? { ...variable, behaviorRules: `${rules ? `${rules} ` : ''}쓸 수 있는 값: ${variable.options!.join(', ')}` } : variable;
    }),
  };
}

function storyMaterial(session: RoleplaySession, options: PromptOptions) {
  const { pending } = session;
  if (!pending || session.problem !== null) throw new Error('뮤즈에게 보낼 행동이 없습니다.');
  const { definition, presentation } = session.world;
  const { settings } = definition;
  const survival = survivalState(session);
  const screen = screenOf(session, options.latestWorlds, options.cardHistory);
  const labels = labelsOf(session, screen);
  const manager = new GameStateManager(definition,
    withWorldbookSwitches(definition, engineState(session, survival ?? null, labels), pending.text));
  manager.incrementTurn();
  const state = manager.getSnapshot();
  const toggled = state.ruleState?.toggledEntries ?? {};
  const { memory, context } = lastTurn(session).checkpoint;
  const clock = storyClock(definition, presentation, labels, state);
  const scenes = session.turns.filter(turn => turn.id > (memory?.through ?? -1));
  const changes = lastTurnChanges(session, labels);

  const entries = filterEntriesByActiveWorldbooks(
    entriesForLiving(definition.entries.filter(entry => entry.audience !== 'player'), survival, pending.text)
      .map(entry => (entry.section === 'chat-history' ? { ...entry, depth: entry.depth ?? DEFAULT_ENTRY_DEPTH } : entry)),
    definition.worldbooks, state,
  );
  const maxContext = settings.maxContext ?? DEFAULT_MAX_CONTEXT;
  const recentTexts = [...historyTexts(session.turns), pending.text].slice(-(settings.lorebookScanDepth ?? DEFAULT_SCAN_DEPTH));
  const matched = matcher.matchWithBudget(entries, recentTexts, state, maxContext, {
    lorebookRecursionDepth: settings.lorebookRecursionDepth ?? 0,
  });
  const allMatched = [...matched.alwaysSend, ...matched.triggered];
  const backgroundRules = survival ? allMatched.filter(entry => entry.alwaysSend && tellsBackgroundDeaths(entry)) : [];
  const hasBackgroundDeaths = backgroundRules.length > 0;
  const isRoster = (entry: Entry) => hasBackgroundDeaths && entry.id === survival?.rosterEntryId;
  const isStoryRule = (entry: Entry) => backgroundRules.some(rule => rule.id === entry.id) || (clock !== null && tellsTime(entry, clock));
  const isKeptLongest = (entry: Entry) => isRoster(entry) || isStoryRule(entry);
  const macros: MacroContext = {
    playerName: session.playerName,
    characterName: definition.entries.find(entry => entry.role === 'character' && entry.enabled)?.name ?? definition.name,
    worldName: definition.name,
    variables: shownValues(state.variables, Infinity),
    readableIds: new Set(definition.variables
      .filter(variable => isAiReadable(variable, state, definition.worldbooks)).map(variable => variable.id)),
  };
  const cardText = (text: string) => expandMacros(text, macros).replace(RESERVED_TAG, '＜');
  const card = ({ role, content }: PromptMessage): StoryMessage => ({ kind: 'card', role, content: cardText(content) });
  const system = (content: string) => card({ role: 'system', content });
  const fact = (tag: string, data: unknown): StoryMessage => ({ kind: 'fact', role: 'system', tag, content: quote(data) });
  const appearances = appearanceHints(session, options.latestWorlds ?? [], options.cardHistory, survival);
  const staticFormat = builder.buildStaticFormatBlock(withAllowedValues(definition));
  const deaths = survival ? deathFacts(survival, definition, state, memory?.text ?? null, hasBackgroundDeaths) : null;
  const guide: GuideInput = {
    play: screen?.play, location: buildLocationPromptLine(definition, state, presentation),
    submit: options.submitInstruction, summaryThrough: pending.summaryThrough, hasMemory: memory !== null,
    hasSurvival: survival !== undefined, hasDeaths: Boolean(survival?.deceased.length), hasClock: clock !== null,
    countRules: countRulesToTell(definition, state, labels),
    tallyRules: tallyRulesToTell(definition, state),
    hasBackgroundDeaths,
    hasAppearances: appearances.length > 0, omitted: [],
  };

  function history({ excerpts }: Cut, matchedEntries: Entry[], world: WorldDefinition): StoryMessage[] {
    const messages = scenes.flatMap((turn): StoryMessage[] => {
      const record = (kind: 'player' | 'scene', role: PromptRole, text: string): StoryMessage => {
        const content = excerpt(text, excerpts.get(turn.id));
        return { kind, role, turnId: turn.id, content, isExcerpt: content !== text };
      };
      return [
        ...(turn.playerText === null ? [] : [record('player', 'user', turn.playerText)]),
        record('scene', 'assistant', sceneText(turn)),
      ];
    });
    messages.push({ kind: 'player', role: 'user', content: pending!.text });
    for (const { apiRole, content, depth } of builder.buildDepthEntries(world, state, matchedEntries, undefined, toggled)) {
      messages.splice(Math.max(0, messages.length - depth), 0, card({ role: apiRole, content }));
    }
    return messages;
  }

  function assemble(cut: Cut) {
    const isKept = (entry: Entry) => !cut.dropped.has(entry.id);
    const world = { ...definition, ...WITHOUT_JUDGE, entries: entries.filter(isKept) };
    const matchedEntries = allMatched.filter(isKept);
    const prefix: StoryMessage[] = [
      ...builder.buildSystemMessages(world, state, undefined, undefined, state.ruleState?.activeDirectives ?? [], toggled).map(card),
      fact('주인공', { name: session.playerName }),
      ...(staticFormat ? [system(staticFormat)] : []),
      ...builder.buildExampleMessages(world, state, undefined, undefined, toggled)
        .map((message): StoryMessage => ({ ...card(message), kind: message.role === 'system' ? 'mark' : 'example' })),
      ...builder.buildTriggeredSystemMessages(world, state, matched.triggered.filter(isKept), toggled).map(card),
      ...(cut.hasAppearances && appearances.length ? [fact('그림의 생김새', appearances)] : []),
      { kind: 'mark', role: 'system', content: '[Start a new Chat]' },
      ...(memory ? [{ kind: 'summary' as const, role: 'system' as const, content: memory.text }] : []),
    ];
    const middle = history(cut, matchedEntries, world);
    const variables = shownValues(state.variables, cut.valueChars);
    const format = builder.buildFormatBlock(world, { ...state, variables }, changes);
    const suffix: StoryMessage[] = [
      ...context.map(system),
      ...(format ? [{ kind: 'state' as const, role: 'system' as const, content: format }] : []),
      ...(deaths ? [fact('사망 기록', deaths)] : []),
      ...builder.buildPostHistoryEntries(world, state, matchedEntries).map(({ apiRole, content }) => card({ role: apiRole, content })),
      ...(clock ? [fact('시간 기록', timeFacts(clock, session.turns, state.variables[clock.variable.id]))] : []),
    ];
    return { prefix, middle, suffix };
  }

  const triggeredFromLast = [...matched.triggered].reverse();
  const alwaysSentFromLast = entries.filter(entry => entry.alwaysSend && entry.role !== 'greeting')
    .sort((left, right) => Number(right.role === 'example') - Number(left.role === 'example') || right.position - left.position);

  return {
    scenes, summaryThrough: pending.summaryThrough,
    droppable: triggeredFromLast.filter(entry => !isKeptLongest(entry)),
    lastDroppable: alwaysSentFromLast.filter(entry => !isKeptLongest(entry)),
    keptLongest: [...entries.filter(isRoster), ...[...triggeredFromLast, ...alwaysSentFromLast].filter(entry => isStoryRule(entry) && !isRoster(entry))],
    report(cut: Cut, prompt: string, maxChars: number): PromptReport {
      const directives = state.ruleState?.activeDirectives ?? [];
      const isWritten = (text: string) => prompt.includes(cardText(text).trim());
      const guide = (kind: PromptGuide['kind'], source: string, text: string): PromptGuide =>
        ({ kind, source, text, isIncluded: isWritten(text) });
      const excerpted = scenes.filter(turn => [turn.playerText ?? '', sceneText(turn)]
        .some(text => excerpt(text, cut.excerpts.get(turn.id)) !== text)).length;
      return {
        maxChars, chars: prompt.length,
        omitted: entries.filter(entry => cut.dropped.has(entry.id)).map(({ id, name }) => ({ id, name })),
        storyRules: allMatched.filter(isKeptLongest).map(entry => ({
          id: entry.id, name: entry.name,
          tells: [
            ...(clock !== null && tellsTime(entry, clock) ? ['time' as const] : []),
            ...(backgroundRules.some(rule => rule.id === entry.id) ? ['deaths' as const] : []),
            ...(isRoster(entry) ? ['roster' as const] : []),
          ],
          isIncluded: isWritten(entry.content),
        })),
        guides: [
          ...context.map(text => guide('context', '', text)),
          ...directives.map(({ id, content }) => guide('directive', id, content)),
        ],
        scenes: { whole: scenes.length - excerpted, excerpted },
        hasTimeCheck: clock !== null, hasDeathCheck: hasBackgroundDeaths,
        hasCutValues: cut.valueChars !== Infinity,
        hasOmittedAppearances: appearances.length > 0 && !cut.hasAppearances,
        asksForSummary: pending.summaryThrough !== null,
      };
    },
    trimmedByEngine(): Set<number> {
      const { prefix, middle, suffix } = assemble(WHOLE);
      const kept = new Set(builder.buildMessageHistory([...prefix, ...middle, ...suffix], maxContext, prefix.length, suffix.length));
      return new Set(middle.flatMap(message => (kept.has(message) || message.turnId === undefined ? [] : [message.turnId])));
    },
    render(cut: Cut): string {
      const { prefix, middle, suffix } = assemble(cut);
      const input = {
        ...guide, hasAppearances: guide.hasAppearances && cut.hasAppearances,
        omitted: entries.filter(entry => cut.dropped.has(entry.id)).slice(0, 20).map(entry => quote(entry.name.slice(0, 60))),
      };
      return [
        openingGuide(input), '<이야기>', ...[...prefix, ...middle, ...suffix].map(renderMessage), '</이야기>', closingGuide(input),
      ].join('\n');
    },
  };
}

const ROLE_NAMES: Record<PromptRole, string> = { system: '안내', user: '플레이어', assistant: '상대' };

function renderMessage({ kind, role, content, tag, turnId, isExcerpt }: StoryMessage): string {
  const number = turnId === undefined ? '' : ` 번호="${turnId}"${isExcerpt ? ' 발췌="예"' : ''}`;
  switch (kind) {
    case 'card': return `<규칙>\n${content}\n</규칙>`;
    case 'example': return `<예시 말="${ROLE_NAMES[role]}">\n${content}\n</예시>`;
    case 'mark': return content;
    case 'state': return `<현재 상태>\n${content}\n</현재 상태>`;
    case 'scene': return `<장면${number}>${quote(content)}</장면>`;
    case 'player': return `<플레이어${number || ' 이번 행동="예"'}>${quote(content)}</플레이어>`;
    case 'summary': return `<줄거리>${quote(content)}</줄거리>`;
    case 'fact': return `<${tag}>${content}</${tag}>`;
  }
}

function sceneSize(turn: SavedTurn): number {
  return sceneText(turn).length + (turn.playerText?.length ?? 0);
}

export function recentSceneIds(scenes: readonly SavedTurn[]): Set<number> {
  const recent = new Set<number>();
  let size = 0;
  for (const turn of [...scenes].reverse()) {
    size += sceneSize(turn);
    if (recent.size >= RECENT_SCENES && size > RECENT_SCENE_CHARS) break;
    recent.add(turn.id);
  }
  return recent;
}

export interface PromptSize {
  chars: number;
  isTrimmed: boolean;
  scenes: { id: number; chars: number; isRecent: boolean }[];
}

export function wholePromptSize(session: RoleplaySession, options: PromptOptions = {}): PromptSize {
  const material = storyMaterial(session, options);
  const recent = recentSceneIds(material.scenes);
  return {
    chars: material.render(WHOLE).length, isTrimmed: material.trimmedByEngine().size > 0,
    scenes: material.scenes.map(turn => ({ id: turn.id, chars: sceneSize(turn), isRecent: recent.has(turn.id) })),
  };
}

export function buildActorPrompt(session: RoleplaySession, options: PromptOptions = {}): string {
  return writeActorPrompt(session, options).prompt;
}

export function writeActorPrompt(session: RoleplaySession, options: PromptOptions = {}): ActorPrompt {
  const max = options.maxChars ?? DEFAULT_PROMPT_MAX_CHARS;
  if (!Number.isSafeInteger(max) || max <= 0) throw new Error('지시문 길이 상한이 올바르지 않습니다.');
  const material = storyMaterial(session, options);
  const { prompt, cut } = fittedPrompt(material, max);
  return { prompt, report: () => material.report(cut, prompt, max) };
}

function fittedPrompt(material: ReturnType<typeof storyMaterial>, max: number): { prompt: string; cut: Cut } {
  const excerpts = new Map([...material.trimmedByEngine()].map(id => [id, EXCERPT_LIMITS[0]!]));
  const dropped = new Set<string>();
  const cut = { ...WHOLE, excerpts, dropped };
  let prompt = material.render(cut);
  const isFitting = () => {
    prompt = material.render(cut);
    return prompt.length <= max;
  };
  if (prompt.length <= max) return { prompt, cut };

  const recent = recentSceneIds(material.scenes);
  const ids = material.scenes.map(turn => turn.id);
  const source = ids.filter(id => id <= (material.summaryThrough ?? -1));
  const middle = ids.filter(id => !source.includes(id) && !recent.has(id));
  const shorten = (group: readonly number[], limits = EXCERPT_LIMITS) => group.length > 0 && limits.some(limit => {
    const before = new Map(excerpts);
    for (const id of group) excerpts.set(id, limit);
    if (!isFitting()) return false;
    for (const id of [...group].reverse()) {
      const old = before.get(id);
      if (old === undefined) excerpts.delete(id);
      else excerpts.set(id, old);
      if (isFitting()) continue;
      excerpts.set(id, limit);
      break;
    }
    return isFitting();
  });
  if (shorten(middle) || shorten(source)) return { prompt, cut };
  const tail = ids.filter(id => !source.includes(id) && !middle.includes(id));
  if (tail.slice(0, -1).some(id => shorten([id])) || shorten(tail.slice(-1), LAST_SCENE_LIMITS)) return { prompt, cut };
  const drop = (entries: readonly Entry[]) => entries.some(entry => {
    if (dropped.has(entry.id)) return false;
    dropped.add(entry.id);
    return isFitting();
  });
  const oversized = [...material.droppable, ...material.lastDroppable, ...material.keptLongest]
    .filter(entry => entry.content.length > max / 3).sort((left, right) => right.content.length - left.content.length);
  if (drop(oversized) || drop(material.droppable)) return { prompt, cut };
  for (const limit of VALUE_LIMITS) {
    cut.valueChars = limit;
    if (isFitting()) return { prompt, cut };
  }
  if (drop(material.lastDroppable)) return { prompt, cut };
  cut.hasAppearances = false;
  if (isFitting() || drop(material.keptLongest) || shorten(tail.slice(-1))) return { prompt, cut };
  throw new Error('지시문 길이 상한이 답 형식과 필수 자료를 담기에 너무 작습니다.');
}
