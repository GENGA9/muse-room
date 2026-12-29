import type { SessionSummary, SessionView, StartAnswer, Stat, StatChange, Turn } from '../contract';
import type { EngineValue, GameState, RuleState } from '../vendor/yumina-engine/engine.js';
import { GameStateManager, isAiReadable } from '../vendor/yumina-engine/engine.js';
import { planAutoValues, type CountQuestion } from './auto-values';
import { latestPictures, ownScreen, type LatestPictures, type PanelScreen } from './catalog';
import { readableBroadcasts } from './broadcast';
import type { CardHistory } from './fingerprint';
import { withCheckpointChanges, withWholeCheckpoints } from './checkpoint-changes';
import { copy, MAX_TEXT, parseJson, record } from './data';
import { directiveProblems } from './directive-problems';
import { runEngine } from './engine';
import type { EngineInput, RejectedDirective } from './engine';
import type { LayoutPanel } from './layout';
import { readOwnWriting, withOwnWriting, withoutBorrowedIds, type OwnWriting } from './own';
import { killBroadcasts, sessionPanels, shownNotices, type PanelSource } from './panels';
import {
  buildPresentedStats, formatPresentedChange, resolveInitialLocation, resolveNextLocation,
  placeNameOf, presentSavedChanges,
  resolveSegmentPortraits, resolveSessionLocation, type WorldPresentation,
} from './presentation';
import { rawValue, rawVariables } from './raw-values';
import { limitVoices, parseActorReply, parseChoices, parseSegments, thoughtLine } from './reply';
import type { ActorSegment } from './reply';
import { cleanDialogueText, expandMacros } from './sanitize';
import { startFormValues, type StartFormDeclaration } from './start-form';
import { storyClock, unlistedPeriodProblem } from './story-time';
import { playerNameVariableId, survivalState, type Death, type SurvivalState } from './survival';
import { timeQuestionFor, type TimeQuestion } from './time-question';
import { summarizeWorld, validValue, validateWorld } from './world';
import type { RoleplayWorld } from './world';

const WHOLE_CHECKPOINTS_MAX_CHARS = 1_000_000;
const MAX_NOTICES = 8;
const MAX_NOTICE = 240;
const BROADCAST_ONLY_TEXT = '킬 방송이 울렸다.';
const MAX_DEAD_ACTIONS = 6;
const CONFIRM_DEATHS = '위 항목은 이미 사망한 인물이 지금 행동하거나 말하면 고치세요. 시신·유품·회상·환각·소문이거나 이름을 정하지 않은 사망이라 맞으면 그대로 두세요. 고쳤든 그대로 두었든 다시 제출할 때는 deathsChecked: true를 반드시 함께 넣으세요. 넣으면 사망 검사는 되풀이하지 않습니다.';
const CONFIRM_DIRECTIVES = '바꾸려던 값이 사라지지 않게 위 지시문을 고치고, 필요 없으면 빼세요. 고쳤든 그대로 두었든 다시 제출할 때는 directivesChecked: true를 반드시 함께 넣으세요. 넣으면 다시 묻지 않고 저장하며, 그래도 적용할 수 없는 지시문만 빠집니다.';

export interface TurnInputs {
  now: number;
  random: () => number;
}

export interface Memory {
  through: number;
  text: string;
}

export interface Checkpoint {
  variables: Record<string, EngineValue>;
  rules: RuleState | null;
  context: string[];
  memory: Memory | null;
  choices: string[];
  location?: string | null;
}

export interface SavedTurn {
  id: number;
  playerText: string | null;
  clientMessageId: string | null;
  segments: ActorSegment[];
  changes: StatChange[];
  createdAt: number;
  checkpoint: Checkpoint;
  revision?: number;
  notices?: string[];
}

export interface PendingTurn {
  text: string;
  clientMessageId: string;
  summaryThrough: number | null;
}

export interface RoleplaySession {
  version: 1;
  id: string;
  world: RoleplayWorld;
  greetingId: string;
  playerName: string;
  updatedAt: number;
  revision: number;
  nextTurnId: number;
  problem: string | null;
  pending: PendingTurn | null;
  seen: string[];
  turns: SavedTurn[];
  own?: OwnWriting;
}

export function lastTurn(session: RoleplaySession): SavedTurn {
  const turn = session.turns.at(-1);
  if (!turn) throw new Error('세션에 시작 장면이 없습니다.');
  return turn;
}

function shownVariables(
  session: RoleplaySession, variables: Record<string, EngineValue>, survival: SurvivalState | null | undefined,
): Record<string, EngineValue> {
  return withOwnWriting(session.own, survival?.reconcile(variables) ?? variables, session.world.definition, sameStudent(survival));
}

export function sameStudent(survival: SurvivalState | null | undefined): (left: string, right: string) => boolean {
  return (left, right) => {
    if (left === right) return true;
    const found = survival?.characterNamed(left);
    return found !== undefined && found === survival?.characterNamed(right);
  };
}

export function engineState(
  session: RoleplaySession,
  survival: SurvivalState | null = survivalState(session) ?? null,
  labels: WorldPresentation | undefined = session.world.presentation,
  turn: SavedTurn = lastTurn(session),
): GameState {
  const checkpoint = copy(turn.checkpoint);
  return {
    worldId: session.world.definition.id,
    activeGreetingId: session.greetingId,
    turnCount: session.turns.length - 1,
    variables: rawVariables(
      session.world.definition, shownVariables(session, checkpoint.variables, survival), labels, session.playerName,
    ),
    metadata: {},
    ...(checkpoint.rules ? { ruleState: checkpoint.rules } : {}),
  };
}

function makeCheckpoint(
  state: GameState,
  context: string[],
  choices: string[],
  memory: Memory | null,
  location?: string | null,
): Checkpoint {
  const source = state.ruleState;
  const rules = source ? {
    disabledRules: source.disabledRules,
    activeDirectives: source.activeDirectives,
    cooldowns: source.cooldowns,
    fireCounts: source.fireCounts,
    prevVars: source.prevVars,
    toggledEntries: source.toggledEntries,
    toggledVariables: source.toggledVariables ?? {},
    toggledWorldbooks: source.toggledWorldbooks ?? {},
  } : null;
  return copy({
    variables: state.variables,
    rules,
    context,
    choices,
    memory,
    ...(location !== undefined ? { location } : {}),
  });
}

export function timestamp(now: number): number {
  if (!Number.isFinite(now)) throw new Error('세션 시각이 올바르지 않습니다.');
  return now;
}

export function startSession(world: RoleplayWorld, input: TurnInputs & {
  id: string;
  greetingId?: string;
  playerName?: string;
  form?: readonly StartAnswer[];
  startForm?: StartFormDeclaration | undefined;
}): RoleplaySession {
  const opening = input.greetingId === undefined ? world.openings[0] : world.openings.find(item => item.id === input.greetingId);
  if (!opening) throw new Error('시작 장면을 찾을 수 없습니다.');
  const formValues = startFormValues(input.startForm ?? world.presentation?.start, input.form ?? [], input.random);
  const formName = formValues[playerNameVariableId];
  const playerName = (typeof formName === 'string' && formName) || input.playerName?.trim() || world.definition.settings.playerName?.trim() || '플레이어';
  if (playerName.length > 120 || !input.id.trim()) throw new Error('세션 정보가 올바르지 않습니다.');
  const now = timestamp(input.now);
  const defaults = new GameStateManager(world.definition).getSnapshot();
  const variables: Record<string, EngineValue> = { ...defaults.variables, ...opening.initialValues, ...formValues };
  const unusable = world.definition.variables.find(variable => variable.id in formValues && !validValue(variable, variables[variable.id]));
  if (unusable) throw new Error(`시작 양식의 값이 올바르지 않습니다 (${unusable.name}).`);
  const playerNameVar = world.definition.variables.find(item => item.id === playerNameVariableId && item.type === 'string');
  if (playerNameVar && variables[playerNameVariableId] === '' && validValue(playerNameVar, playerName)) {
    variables[playerNameVariableId] = playerName;
  }
  const initial = runEngine(world.definition, {
    ...defaults, activeGreetingId: opening.id, variables,
  }, input);
  const characterName = world.definition.entries.find(entry => entry.role === 'character' && entry.enabled)?.name
    ?? world.definition.name;
  const readableIds = new Set(
    world.definition.variables
      .filter(variable => isAiReadable(variable, initial.state, world.definition.worldbooks))
      .map(variable => variable.id),
  );
  const macroContext = {
    playerName,
    characterName,
    worldName: world.definition.name,
    variables: initial.state.variables,
    readableIds,
  };
  const segments = copy(opening.segments).map(segment => ({
    ...segment,
    display: cleanDialogueText(expandMacros(segment.display, macroContext)) || segment.display,
    voice: segment.voice === null ? null : (cleanDialogueText(expandMacros(segment.voice, macroContext)) || null),
  }));
  const choices = opening.choices.map(choice => expandMacros(choice, macroContext).slice(0, 240));
  const initialLocation = resolveInitialLocation(world.presentation, initial.state.variables, opening.id);
  return {
    version: 1, id: input.id, world: copy(world), greetingId: opening.id, playerName, updatedAt: now,
    revision: 0, nextTurnId: 1, problem: null, pending: null, seen: [],
    turns: [{
      id: 0, playerText: null, clientMessageId: null, segments, changes: [], createdAt: now,
      ...noticesOf(initial.rules.notifications),
      checkpoint: makeCheckpoint(
        initial.state,
        initial.rules.contextMessages.map(item => item.message),
        choices,
        null,
        initialLocation,
      ),
    }],
  };
}

function noticesOf(notifications: readonly { message: string }[]): Pick<SavedTurn, 'notices'> {
  const notices = notifications.map(item => item.message.slice(0, MAX_NOTICE)).slice(0, MAX_NOTICES);
  return notices.length ? { notices } : {};
}

export function failTurn(session: RoleplaySession, revision: number, problem: string, now: number): RoleplaySession {
  if (!session.pending || session.revision !== revision || session.problem !== null) return session;
  return { ...session, updatedAt: timestamp(now), revision: session.revision + 1, problem: problem.trim().slice(0, 300) || '뮤즈의 답을 처리하지 못했습니다.' };
}

export function rewindSession(session: RoleplaySession, turnId: number, now: number): RoleplaySession {
  const index = session.turns.findIndex(turn => turn.id === turnId);
  if (index < 0) throw new Error('되돌릴 턴을 찾을 수 없습니다.');
  return {
    ...session, updatedAt: timestamp(now), revision: session.revision + 1,
    turns: session.turns.slice(0, index + 1), pending: null, problem: null,
  };
}

function shown(value: EngineValue): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

export interface ApplyResult {
  session: RoleplaySession;
  status: 'applied' | 'stale' | 'invalid';
  rejected: RejectedDirective[];
  firedRules: string[];
  notifications: string[];
  problems?: string[];
  timeQuestion?: TimeQuestion;
  countQuestion?: CountQuestion;
}

export function applyActorReply(session: RoleplaySession, input: TurnInputs & {
  revision: number;
  reply: unknown;
  narrateDeadSpeakers?: boolean | undefined;
  deathsChecked?: boolean | undefined;
  directivesChecked?: boolean | undefined;
  isTimeSettled?: boolean | undefined;
  latestWorlds?: readonly RoleplayWorld[] | undefined;
  cardHistory?: CardHistory | undefined;
}): ApplyResult {
  const output: ApplyResult = { session, status: 'stale', rejected: [], firedRules: [], notifications: [] };
  const pending = session.pending;
  if (!pending || input.revision !== session.revision || session.problem !== null) return output;
  const now = timestamp(input.now);
  try {
    const reply = parseActorReply(input.reply);
    const previous = lastTurn(session).checkpoint;
    const world = session.world.definition;
    const survival = survivalState(session);
    const problems: string[] = [];
    const isConfirmed = Boolean(input.narrateDeadSpeakers || input.deathsChecked || input.directivesChecked);
    const screen = screenOf(session, input.latestWorlds, input.cardHistory);
    const play = screen?.play;
    const labels = labelsOf(session, screen);
    const segments = reply.segments.map(segment => withAllowedThought(segment, play?.thoughts?.maxLength, session.playerName)).map((segment, index): ActorSegment => {
      if (segment.kind !== 'speech' || segment.speaker === null) return segment;
      const deceased = survival?.deadSpeaker(segment.speaker);
      if (!deceased) return segment;
      if (isConfirmed) {
        const lead = `${deceased.name}의 지난 말이 기억 속에 떠올랐다. “`;
        return {
          kind: 'narration', speaker: null, voice: null, expression: 'normal', motion: null,
          display: `${lead}${segment.display.slice(0, MAX_TEXT - lead.length - 1)}”`,
        };
      }
      problems.push(`segments[${index}]: ${deceased.name}은(는) 이미 사망했습니다. 현재 장면의 대사를 고치세요. 회상·녹음·환각은 narration으로 쓰세요. 과거 대사 인용으로 남기려면 narrateDeadSpeakers: true로 다시 제출할 수 있습니다.`);
      return segment;
    });
    const original = engineState(session, survival ?? null, labels);
    const next = { ...original, turnCount: original.turnCount + 1 };
    const turnInput = {
      rawValue: (variable, value, current) => rawValue(variable, value, labels, current),
      survival: survival && { countId: survival.countId, ...survival.withReply(segments) },
      turn: {
        directives: reply.directives, playerText: pending.text,
        actorText: segments.map(segment => segment.display).join('\n'),
      },
    } satisfies Omit<EngineInput, 'random'>;
    const plan = planAutoValues(world, next, { ...turnInput, labels, past: session.turns.map(({ checkpoint }) => checkpoint) });
    const result = runEngine(plan.definition, next, { ...turnInput, random: input.random, leftToRules: plan.leftToRules });
    if (!isConfirmed) {
      if (survival) problems.push(...deadActionProblems(survival, segments), ...unnamedDeathProblems(survival, original.variables, result.state.variables));
      const clock = storyClock(world, session.world.presentation, labels, original);
      const unlisted = clock && unlistedPeriodProblem(clock, original.variables[clock.variable.id], result.state.variables[clock.variable.id]);
      const unapplied = [...directiveProblems(result.rejected, { definition: world, state: original, labels }), ...(unlisted ? [unlisted] : [])];
      const time = clock && !input.isTimeSettled ? timeQuestionFor(clock, {
        definition: world, turns: session.turns, playerText: pending.text, before: original, after: result.state,
      }) : null;
      const counts = input.isTimeSettled ? [] : plan.asked;
      const asked = [
        ...endingWith(problems, CONFIRM_DEATHS), ...endingWith(unapplied, CONFIRM_DIRECTIVES), ...(time ? [time.problem] : []),
        ...counts.map(({ problem }) => problem),
      ];
      if (asked.length) {
        return {
          ...output, status: 'invalid', problems: asked, rejected: result.rejected,
          ...(time ? { timeQuestion: time.question } : {}), ...(counts[0] ? { countQuestion: counts[0].question } : {}),
        };
      }
    }
    const markers = session.own?.markers ?? play?.markers;
    const written = markers ? withoutBorrowedIds(result.state.variables, markers.variable, session.own) : result.state.variables;
    result.state.variables = withOwnWriting(session.own, written, world, sameStudent(survival));
    const presentation = session.world.presentation;
    const changes = world.variables.filter(variable => !variable.internal).flatMap<StatChange>(variable => {
      const before = original.variables[variable.id];
      const after = result.state.variables[variable.id];
      if (before === undefined || after === undefined || JSON.stringify(before) === JSON.stringify(after)) return [];
      if (presentation?.stats) {
        const formatted = formatPresentedChange(variable, before, after, presentation);
        return formatted ? [formatted] : [];
      }
      return [{ id: variable.id, name: variable.name, from: shown(before), to: shown(after) }];
    });
    const nextLocation = resolveNextLocation(presentation, result.state.variables, previous.location, reply.location);
    const memory = reply.summary?.trim() && pending.summaryThrough !== null
      ? { text: reply.summary, through: pending.summaryThrough } : previous.memory;
    const turn: SavedTurn = {
      id: session.nextTurnId, playerText: pending.text, clientMessageId: pending.clientMessageId,
      segments: limitVoices(segments), changes, createdAt: now, revision: input.revision,
      ...noticesOf(result.rules.notifications),
      checkpoint: makeCheckpoint(
        result.state,
        result.rules.contextMessages.map(item => item.message),
        reply.choices,
        memory,
        nextLocation,
      ),
    };
    return {
      session: {
        ...session, updatedAt: now, revision: session.revision + 1, nextTurnId: session.nextTurnId + 1,
        problem: null, pending: null, turns: [...session.turns, turn],
      },
      status: 'applied', rejected: result.rejected, firedRules: result.rules.firedIds,
      notifications: result.rules.notifications.map(item => item.message),
    };
  } catch (error) {
    return {
      ...output, status: 'invalid', session: failTurn(session, input.revision,
        error instanceof Error ? error.message : '뮤즈의 답을 처리하지 못했습니다.', input.now),
    };
  }
}

function endingWith(problems: readonly string[], confirmation: string): string[] {
  return problems.length ? [...problems.slice(0, -1), `${problems.at(-1)} ${confirmation}`] : [];
}

function deathNote({ day, cause }: Pick<Death, 'day' | 'cause'>): string {
  const known = [day === null ? '이전 턴까지' : `${day}일차에`, '사망했습니다', cause === null ? '' : `(사인: ${cause})`];
  return known.filter(Boolean).join(' ');
}

function deadActionProblems(survival: SurvivalState, segments: readonly ActorSegment[]): string[] {
  const texts = survival.textsWithoutMarks(segments);
  const found = segments.flatMap((segment, seq) => segment.kind === 'speech' && survival.deadSpeaker(segment.speaker ?? '') ? []
    : survival.deadActions(segment, seq, texts).map(({ character, sentence }) => {
      const death = survival.deathRecords.find(item => item.character.id === character.id);
      return `segments[${seq}]: ${character.name}은(는) ${deathNote(death ?? { day: null, cause: null })}. 지금 살아 움직이거나 곁에 있는 것처럼 읽히는 문장: “${sentence}”`;
    }));
  return found.length <= MAX_DEAD_ACTIONS ? found : [...found.slice(0, MAX_DEAD_ACTIONS), `같은 문제가 있는 문장이 ${found.length - MAX_DEAD_ACTIONS}개 더 있습니다.`];
}

function unnamedDeathProblems(survival: SurvivalState, before: Record<string, EngineValue>, after: Record<string, EngineValue>): string[] {
  const from = before[survival.countId];
  const to = after[survival.countId];
  if (typeof from !== 'number' || typeof to !== 'number') return [];
  const { named, unmatched } = survival.deathReport(before, after);
  if (from - to <= named) return [];
  const unknown = unmatched.length ? ` 명부에서 찾지 못한 이름: ${unmatched.slice(0, 5).join(', ')}.` : '';
  return [`directives: 생존자가 ${from}명에서 ${to}명으로 ${from - to}명 줄었는데 새로 기록된 사망자는 ${named}명입니다.${unknown} 나머지 사망자의 이름을 명부에 있는 그대로 dead-names나 kill-log에 적거나, 생존자 수를 바로잡으세요.`];
}

function withAllowedThought(segment: ActorSegment, maxLength: number | undefined, playerName: string): ActorSegment {
  if (segment.thought === undefined) return segment;
  const { thought, ...spoken } = segment;
  const isPlayer = segment.speaker?.trim() === playerName.trim();
  return maxLength !== undefined && !isPlayer && thoughtLine(thought, maxLength) !== null ? segment : spoken;
}

export function serializeSession(session: RoleplaySession): string {
  const whole = JSON.stringify(session);
  if (whole.length <= WHOLE_CHECKPOINTS_MAX_CHARS) return whole;
  return JSON.stringify({ ...session, version: 2, turns: withCheckpointChanges(session.turns) });
}

export function restoreSession(json: string): RoleplaySession {
  const data = parseJson(json, 48);
  if (!record(data) || (data['version'] !== 1 && data['version'] !== 2) || typeof data['id'] !== 'string' ||
      !Number.isSafeInteger(data['revision']) || !Number.isSafeInteger(data['nextTurnId']) ||
      !Number.isFinite(data['updatedAt']) || typeof data['playerName'] !== 'string' ||
      typeof data['greetingId'] !== 'string' || !record(data['world']) || !Array.isArray(data['world']['openings']) ||
      !data['world']['openings'].every(opening => record(opening) && typeof opening['id'] === 'string') ||
      !Array.isArray(data['world']['tags']) || !data['world']['tags'].every(tag => typeof tag === 'string') ||
      (data['world']['warnings'] !== undefined && (!Array.isArray(data['world']['warnings']) ||
        !data['world']['warnings'].every(item => typeof item === 'string'))) ||
      (data['world']['cover'] !== null && typeof data['world']['cover'] !== 'string') ||
      !Array.isArray(data['seen']) || !data['seen'].every(item => typeof item === 'string') ||
      !Array.isArray(data['turns']) || data['turns'].length === 0) throw new Error('지원하는 세션 저장 형식이 아닙니다.');
  const turns = data['version'] === 2 ? withWholeCheckpoints(data['turns']) : data['turns'];
  const { own: rawOwn, ...kept } = data;
  const own = readOwnWriting(rawOwn);
  const saved = { ...kept, version: 1, turns, ...(own ? { own } : {}) } as unknown as RoleplaySession;
  const world = validateWorld(saved.world.definition, saved.world);
  const ids = new Set<number>();
  for (const [index, turn] of saved.turns.entries()) {
    if (!record(turn) || !Number.isSafeInteger(turn.id) || (index === 0 ? turn.id !== 0 : turn.id <= (saved.turns[index - 1]?.id ?? 0)) ||
        turn.id >= saved.nextTurnId || !record(turn.checkpoint) || !record(turn.checkpoint.variables) ||
        (index === 0 ? turn.playerText !== null || turn.clientMessageId !== null :
          typeof turn.playerText !== 'string' || !saved.seen.includes(turn.clientMessageId ?? '')) ||
        !Array.isArray(turn.changes) || !Number.isFinite(turn.createdAt) ||
        (turn.revision !== undefined && !Number.isSafeInteger(turn.revision)) ||
        !Array.isArray(turn.checkpoint.context) || !turn.checkpoint.context.every(item => typeof item === 'string') ||
        (turn.checkpoint.location !== undefined && turn.checkpoint.location !== null && typeof turn.checkpoint.location !== 'string') ||
        !savedRules(turn.checkpoint.rules) ||
        world.definition.variables.some(variable => !validValue(variable, turn.checkpoint.variables[variable.id]))) {
      throw new Error('저장된 턴이 올바르지 않습니다.');
    }
    parseSegments(turn.segments);
    parseChoices(turn.checkpoint.choices);
    ids.add(turn.id);
    if (turn.checkpoint.memory !== null && (!record(turn.checkpoint.memory) ||
        !ids.has(turn.checkpoint.memory.through) || typeof turn.checkpoint.memory.text !== 'string')) {
      throw new Error('저장된 줄거리 요약이 올바르지 않습니다.');
    }
  }
  if (!world.openings.some(opening => opening.id === data['greetingId']) || saved.revision < 0 ||
      (saved.problem !== null && (typeof saved.problem !== 'string' || saved.pending === null)) ||
      (saved.pending !== null && (!record(saved.pending) || typeof saved.pending.text !== 'string' ||
        !saved.seen.includes(saved.pending.clientMessageId) || (saved.pending.summaryThrough !== null &&
          !ids.has(saved.pending.summaryThrough))))) throw new Error('저장된 세션 상태가 올바르지 않습니다.');
  return { ...saved, world };
}

function savedRules(value: unknown): boolean {
  if (value === null) return true;
  return record(value) &&
    Array.isArray(value['disabledRules']) && value['disabledRules'].every(id => typeof id === 'string') &&
    Array.isArray(value['activeDirectives']) && value['activeDirectives'].every(directive => record(directive) &&
      typeof directive['id'] === 'string' && typeof directive['content'] === 'string' && typeof directive['position'] === 'string') &&
    record(value['prevVars']) &&
    [value['cooldowns'], value['fireCounts']].every(map => record(map) && Object.values(map).every(item => typeof item === 'number')) &&
    [value['toggledEntries'], value['toggledVariables'], value['toggledWorldbooks']]
      .every(map => record(map) && Object.values(map).every(item => typeof item === 'boolean'));
}

function sessionStats(session: RoleplaySession, variables: Record<string, EngineValue>): Stat[] {
  const { definition, presentation } = session.world;
  if (presentation?.stats) {
    return buildPresentedStats(definition, variables, presentation);
  }
  return definition.variables.filter(variable => !variable.internal).flatMap<Stat>(variable => {
    const value = variables[variable.id];
    if (value === undefined) return [];
    const { id, name, setId } = variable;
    const min = variable.min ?? null;
    const max = variable.max ?? null;
    const group = definition.variableSets?.find(set => set.id === setId)?.name ?? null;
    const base = { id, name, min, max, group };
    if (Array.isArray(value)) {
      return [{ ...base, kind: 'list' as const, value: value.map(item => typeof item === 'string' ? item : JSON.stringify(item)) }];
    }
    const kind = typeof value === 'number' ? min !== null && max !== null ? 'bar' : 'number'
      : typeof value === 'boolean' ? 'flag' : 'text';
    const placeName = placeNameOf(presentation, id, value);
    return [{
      ...base, kind, value: typeof value === 'object' ? shown(value) : value,
      ...(placeName !== undefined ? { displayValue: placeName } : {}),
    }];
  });
}

function portraitFields([picked, ...fallbacks]: string[]) {
  return { portrait: picked ?? null, ...(fallbacks.length ? { portraitFallbacks: fallbacks } : {}) };
}

export function viewSessionWithLatestArt(
  session: RoleplaySession,
  worlds: readonly RoleplayWorld[],
  history?: CardHistory,
): SessionView {
  try {
    return renderSession(session, latestPictures(session.world, worlds, history));
  } catch {
    return viewSession(session);
  }
}

export function viewSession(session: RoleplaySession): SessionView {
  return renderSession(session);
}

function visibleTurn(turn: SavedTurn, source: PanelSource | undefined, parts: ReadonlyMap<string, LayoutPanel>) {
  const notices = parts.get('notices');
  const shown: Pick<Turn, 'broadcasts' | 'notices'> = {};
  if (notices?.part === 'notices') {
    const lines = shownNotices(turn.notices, notices.messages);
    if (lines.length) shown.notices = lines;
  }
  const survival = parts.has('broadcast') ? source?.survival : undefined;
  const broadcasts = survival?.broadcastsOf(turn.id) ?? [];
  if (source && broadcasts.length) shown.broadcasts = killBroadcasts(source, broadcasts);
  const texts = survival?.textsWithoutBroadcasts(turn.id) ?? turn.segments.map(segment => segment.display);
  const readable = readableBroadcasts(turn.segments.map((segment, seq) => texts[seq] ?? segment.display));
  const spoken = turn.segments.map((segment, seq) => ({ segment, seq, text: readable[seq] ?? segment.display }));
  const kept = spoken.filter(({ text }) => text);
  return {
    shown,
    lines: kept.length ? kept : spoken.slice(0, 1).map(({ segment, seq }) => ({
      seq, text: BROADCAST_ONLY_TEXT, segment: { ...segment, kind: 'narration' as const, speaker: null, voice: null },
    })),
  };
}

function savedThought(segment: ActorSegment): { thought?: string } {
  const thought = segment.kind === 'speech' ? thoughtLine(segment.thought) : null;
  return thought === null ? {} : { thought };
}

function renderTurn(
  session: RoleplaySession,
  turn: SavedTurn,
  portraits: WorldPresentation | undefined,
  { lines, shown }: ReturnType<typeof visibleTurn>,
): Turn {
  return {
    id: turn.id, playerText: turn.playerText, createdAt: turn.createdAt,
    changes: presentSavedChanges(session.world.presentation, turn.changes),
    voiceKey: turn.revision === undefined ? null : `${session.id}-${turn.revision}`,
    segments: lines.map(({ segment, seq, text }) => ({
      seq, kind: segment.kind, speaker: segment.speaker, text,
      expression: segment.expression, motion: segment.motion, hasVoice: segment.voice !== null,
      ...savedThought(segment),
      ...(portraits !== undefined ? portraitFields(resolveSegmentPortraits(portraits, segment)) : {}),
    })),
    ...shown,
  };
}

export function screenOf(
  session: RoleplaySession, worlds: readonly RoleplayWorld[] = [], history?: CardHistory,
): PanelScreen | undefined {
  const latest = latestPictures(session.world, worlds, history);
  return latest ? latest.screen : ownScreen(session.world);
}

export function labelsOf(session: RoleplaySession, screen: PanelScreen | undefined): WorldPresentation | undefined {
  return screen?.labels ?? session.world.presentation;
}

function renderSession(session: RoleplaySession, latest?: LatestPictures): SessionView {
  const presentation = session.world.presentation;
  const checkpoint = lastTurn(session).checkpoint;
  const location = latest
    ? latest.locationAt(checkpoint.variables, checkpoint.location, session.greetingId)
    : resolveSessionLocation(presentation, checkpoint.variables, checkpoint.location);
  const portraits = latest ? latest.characters : presentation;
  const { startForm: _startForm, ...world } = summarizeWorld(session.world);
  const survival = survivalState(session);
  const variables = shownVariables(session, checkpoint.variables, survival);
  const screen = latest ? latest.screen : ownScreen(session.world);
  const source: PanelSource | undefined = screen && {
    definition: session.world.definition, variables, labels: screen.labels, pictures: portraits, survival,
    location: location ? { id: location.id, name: location.name } : null, play: screen.play, own: session.own,
  };
  const parts = new Map(screen?.layout.panels.map(panel => [panel.part as string, panel]));
  return {
    id: session.id, world: latest?.covered(world) ?? world, revision: session.revision,
    state: session.problem !== null ? 'failed' : session.pending ? 'waiting' : 'idle',
    problem: session.problem, pendingText: session.pending?.text ?? null,
    playerName: session.playerName,
    ...(location !== undefined ? { location } : {}),
    stats: sessionStats(session, variables),
    ...(screen && source ? { panels: sessionPanels(screen.layout, source) } : {}),
    choices: [...checkpoint.choices],
    turns: session.turns.map(turn => renderTurn(session, turn, portraits, visibleTurn(turn, source, parts))),
  };
}

export function summarizeSession(session: RoleplaySession): SessionSummary {
  const world = session.world.definition;
  return {
    id: session.id, worldId: world.id, worldName: world.name,
    title: session.world.openings.find(opening => opening.id === session.greetingId)?.title ?? world.name,
    updatedAt: session.updatedAt, turnCount: session.turns.length - 1,
    lastLine: readableBroadcasts(lastTurn(session).segments.map(segment => segment.display)).at(-1) ?? '',
  };
}
