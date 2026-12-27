import type { SessionSummary, SessionView, Stat, StatChange } from '../contract';
import type { EngineValue, GameState, RuleState } from '../vendor/yumina-engine/engine.js';
import { GameStateManager, isAiReadable } from '../vendor/yumina-engine/engine.js';
import { latestPictures, type LatestPictures } from './catalog';
import type { CardHistory } from './fingerprint';
import { withCheckpointChanges, withWholeCheckpoints } from './checkpoint-changes';
import { copy, MAX_TEXT, parseJson, record } from './data';
import { runEngine } from './engine';
import type { RejectedDirective } from './engine';
import {
  buildPresentedStats, formatPresentedChange, resolveInitialLocation, resolveNextLocation,
  placeNameOf, presentSavedChanges,
  resolveSegmentPortraits, resolveSessionLocation,
} from './presentation';
import { parseActorReply, parseChoices, parseSegments } from './reply';
import type { ActorSegment } from './reply';
import { cleanDialogueText, expandMacros } from './sanitize';
import { playerNameVariableId, survivalState, type SurvivalState } from './survival';
import { summarizeWorld, validValue, validateWorld } from './world';
import type { RoleplayWorld } from './world';

export const RECENT_TURNS = 4;

const WHOLE_CHECKPOINTS_MAX_CHARS = 1_000_000;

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
}

interface PendingTurn {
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
}

export function lastTurn(session: RoleplaySession): SavedTurn {
  const turn = session.turns.at(-1);
  if (!turn) throw new Error('세션에 시작 장면이 없습니다.');
  return turn;
}

export function engineState(session: RoleplaySession, survival: SurvivalState | null = survivalState(session) ?? null): GameState {
  const checkpoint = copy(lastTurn(session).checkpoint);
  return {
    worldId: session.world.definition.id,
    activeGreetingId: session.greetingId,
    turnCount: session.turns.length - 1,
    variables: survival?.reconcile(checkpoint.variables) ?? checkpoint.variables,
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

function timestamp(now: number): number {
  if (!Number.isFinite(now)) throw new Error('세션 시각이 올바르지 않습니다.');
  return now;
}

export function startSession(world: RoleplayWorld, input: TurnInputs & {
  id: string;
  greetingId?: string;
  playerName?: string;
}): RoleplaySession {
  const opening = input.greetingId === undefined ? world.openings[0] : world.openings.find(item => item.id === input.greetingId);
  if (!opening) throw new Error('시작 장면을 찾을 수 없습니다.');
  const playerName = input.playerName?.trim() || world.definition.settings.playerName?.trim() || '플레이어';
  if (playerName.length > 120 || !input.id.trim()) throw new Error('세션 정보가 올바르지 않습니다.');
  const now = timestamp(input.now);
  const defaults = new GameStateManager(world.definition).getSnapshot();
  const variables: Record<string, EngineValue> = { ...defaults.variables, ...opening.initialValues };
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

function markPending(session: RoleplaySession, text: string, clientMessageId: string, now: number): RoleplaySession {
  const previous = lastTurn(session).checkpoint.memory?.through ?? -1;
  const eligible = session.turns.slice(0, Math.max(0, session.turns.length + 1 - RECENT_TURNS));
  const summaryThrough = eligible.find(turn => turn.id > previous)?.id ?? null;
  return {
    ...session, updatedAt: timestamp(now), revision: session.revision + 1, problem: null,
    pending: { text, clientMessageId, summaryThrough },
  };
}

export function beginTurn(session: RoleplaySession, input: { text: string; clientMessageId: string; now: number }): RoleplaySession {
  if (session.seen.includes(input.clientMessageId)) return session;
  if (session.pending) throw new Error('이전 행동에 대한 답을 기다리고 있습니다.');
  const text = input.text.trim();
  if (!text || text.length > MAX_TEXT || !input.clientMessageId.trim() || input.clientMessageId.length > 160) {
    throw new Error('플레이어의 행동이나 메시지 ID가 올바르지 않습니다.');
  }
  return markPending({ ...session, seen: [...session.seen, input.clientMessageId] }, text, input.clientMessageId, input.now);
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

export function retryTurn(session: RoleplaySession, now: number): RoleplaySession {
  if (session.pending) return markPending(session, session.pending.text, session.pending.clientMessageId, now);
  const turn = lastTurn(session);
  if (turn.playerText === null || turn.clientMessageId === null) throw new Error('다시 쓸 턴이 없습니다.');
  return markPending({ ...session, turns: session.turns.slice(0, -1) }, turn.playerText, turn.clientMessageId, now);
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
}

export function applyActorReply(session: RoleplaySession, input: TurnInputs & {
  revision: number;
  reply: unknown;
  narrateDeadSpeakers?: boolean | undefined;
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
    const segments = reply.segments.map((segment, index): ActorSegment => {
      if (segment.kind !== 'speech' || segment.speaker === null) return segment;
      const deceased = survival?.deadSpeaker(segment.speaker);
      if (!deceased) return segment;
      if (input.narrateDeadSpeakers) {
        const lead = `${deceased.name}의 지난 말이 기억 속에 떠올랐다. “`;
        return {
          kind: 'narration', speaker: null, voice: null, expression: 'normal', motion: null,
          display: `${lead}${segment.display.slice(0, MAX_TEXT - lead.length - 1)}”`,
        };
      }
      problems.push(`segments[${index}]: ${deceased.name}은(는) 이미 사망했습니다. 현재 장면의 대사를 고치세요. 회상·녹음·환각은 narration으로 쓰세요. 과거 대사 인용으로 남기려면 narrateDeadSpeakers: true로 다시 제출할 수 있습니다.`);
      return segment;
    });
    if (problems.length) return { ...output, status: 'invalid', problems };
    const original = engineState(session, survival ?? null);
    const result = runEngine(world, { ...original, turnCount: original.turnCount + 1 }, {
      random: input.random,
      survival,
      turn: {
        directives: reply.directives, playerText: pending.text,
        actorText: segments.map(segment => segment.display).join('\n'),
      },
    });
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
    const memory = reply.summary !== null && pending.summaryThrough !== null
      ? { text: reply.summary, through: pending.summaryThrough } : previous.memory;
    const turn: SavedTurn = {
      id: session.nextTurnId, playerText: pending.text, clientMessageId: pending.clientMessageId,
      segments, changes, createdAt: now, revision: input.revision,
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
  const saved = { ...data, version: 1, turns } as unknown as RoleplaySession;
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

function sessionStats(session: RoleplaySession): Stat[] {
  const { definition, presentation } = session.world;
  const checkpoint = lastTurn(session).checkpoint;
  const variables = survivalState(session)?.reconcile(checkpoint.variables) ?? checkpoint.variables;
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

function renderSession(session: RoleplaySession, latest?: LatestPictures): SessionView {
  const presentation = session.world.presentation;
  const checkpoint = lastTurn(session).checkpoint;
  const location = latest
    ? latest.locationAt(checkpoint.variables, checkpoint.location, session.greetingId)
    : resolveSessionLocation(presentation, checkpoint.variables, checkpoint.location);
  const portraits = latest ? latest.characters : presentation;
  const world = summarizeWorld(session.world);
  return {
    id: session.id, world: latest?.covered(world) ?? world, revision: session.revision,
    state: session.problem !== null ? 'failed' : session.pending ? 'waiting' : 'idle',
    problem: session.problem, pendingText: session.pending?.text ?? null,
    playerName: session.playerName,
    ...(location !== undefined ? { location } : {}),
    stats: sessionStats(session),
    choices: [...checkpoint.choices],
    turns: session.turns.map(turn => ({
      id: turn.id, playerText: turn.playerText, createdAt: turn.createdAt, changes: presentSavedChanges(presentation, turn.changes),
      voiceKey: turn.revision === undefined ? null : `${session.id}-${turn.revision}`,
      segments: turn.segments.map((segment, seq) => ({
        seq, kind: segment.kind, speaker: segment.speaker, text: segment.display,
        expression: segment.expression, motion: segment.motion, hasVoice: segment.voice !== null,
        ...(portraits !== undefined ? portraitFields(resolveSegmentPortraits(portraits, segment)) : {}),
      })),
    })),
  };
}

export function summarizeSession(session: RoleplaySession): SessionSummary {
  const world = session.world.definition;
  return {
    id: session.id, worldId: world.id, worldName: world.name,
    title: session.world.openings.find(opening => opening.id === session.greetingId)?.title ?? world.name,
    updatedAt: session.updatedAt, turnCount: session.turns.length - 1,
    lastLine: lastTurn(session).segments.at(-1)?.display ?? '',
  };
}
