import type { Condition, Directive, EngineValue, Reaction, Rule, RuleState, WorldDefinition } from '../vendor/yumina-engine/engine.js';
import {
  GameStateManager, ReactionEvaluator, ResponseParser, buildTurnCompleteEvent, runReactionChain,
} from '../vendor/yumina-engine/engine.js';
import { matchShipped } from './catalog';
import type { CardHistory } from './fingerprint';
import { writeActorPrompt, type PromptOptions, type PromptReport } from './prompt';
import { rawValue } from './raw-values';
import { engineState, labelsOf, lastTurn, screenOf } from './session';
import type { RoleplaySession, SavedTurn } from './session';
import { storyClock } from './story-time';
import { dayVariableId, survivalState } from './survival';
import { actionsSinceTimeMoved } from './time-question';
import { actionsPerPeriod } from './time-rule';
import { beginTurn } from './turn';
import type { RoleplayWorld } from './world';

const DEFAULT_ACTION = '주위를 살핀다.';
const DRY_RUN_MESSAGE = 'diagnostics-dry-run';

export interface StoryMoment {
  time: EngineValue | null;
  day: number | null;
  survivors: number | null;
  deaths: number | null;
}

export interface RuleStanding {
  fireCounts: Record<string, number>;
  waitingUntilTurn: Record<string, number>;
}

export interface SavedTurnFacts extends StoryMoment {
  turn: number;
  turnId: number;
  revision: number | null;
  fired: string[] | null;
  standing: RuleStanding | null;
}

export type RuleBlock = 'off' | 'turned-off-in-story' | 'cooldown' | 'fire-limit' | 'conditions';

export interface RuleFacts {
  id: string;
  name: string;
  when: string;
  needs: string;
  gives: string[];
  chance: number | null;
  cooldownTurns: number | null;
  maxFireCount: number | null;
  fired: number | null;
  firedTurns: number[];
  conditionsMetTurns: number;
  blockedNow: RuleBlock | null;
  freeFromTurn: number | null;
}

export interface CardComparison {
  isSameContent: boolean;
  rulesOnlyInLatestCard: string[];
}

export interface CardSources {
  latestWorlds?: readonly RoleplayWorld[] | undefined;
  cardHistory?: CardHistory | undefined;
}

const parser = new ResponseParser();

export function isSameMoment(left: StoryMoment, right: StoryMoment): boolean {
  return left.time === right.time && left.day === right.day && left.survivors === right.survivors && left.deaths === right.deaths;
}

function standingAt(rules: RuleState | null, turn: number): RuleStanding | null {
  return rules && {
    fireCounts: { ...rules.fireCounts },
    waitingUntilTurn: Object.fromEntries(Object.entries(rules.cooldowns).filter(([, until]) => until > turn)),
  };
}

function firedBetween(before: RuleState | null | undefined, after: RuleState | null): string[] | null {
  if (!after || before === null) return null;
  return Object.keys(after.fireCounts).filter(id => (after.fireCounts[id] ?? 0) > (before?.fireCounts[id] ?? 0));
}

export function savedTurnFacts(session: RoleplaySession, sources: CardSources = {}): SavedTurnFacts[] {
  const { definition, presentation } = session.world;
  const labels = labelsOf(session, screenOf(session, sources.latestWorlds, sources.cardHistory));
  const timeId = (labels?.locations ?? presentation?.locations)?.timeVariable;
  const clock = definition.variables.find(variable => variable.id === timeId);
  const survival = survivalState(session);
  return session.turns.map((turn, index): SavedTurnFacts => {
    const { variables, rules } = turn.checkpoint;
    const time = clock && variables[clock.id];
    const day = variables[dayVariableId];
    const count = survival?.deathCounts[index]?.total;
    return {
      turn: index, turnId: turn.id, revision: turn.revision ?? null,
      time: clock && time !== undefined ? rawValue(clock, time, labels) : null,
      day: typeof day === 'number' ? day : null,
      survivors: survival && count !== undefined ? survival.total - survival.deathsBeforeStory - count : null,
      deaths: survival && count !== undefined ? survival.deathsBeforeStory + count : null,
      fired: firedBetween(session.turns[index - 1]?.checkpoint.rules, rules),
      standing: standingAt(rules, index),
    };
  });
}

export interface TimeRuleFacts {
  actionLimit: number;
  finishedActions: number;
}

export function timeRuleFacts(session: RoleplaySession, sources: CardSources = {}): TimeRuleFacts | null {
  const { definition, presentation } = session.world;
  const labels = labelsOf(session, screenOf(session, sources.latestWorlds, sources.cardHistory));
  const state = engineState(session, survivalState(session) ?? null, labels);
  const clock = storyClock(definition, presentation, labels, state);
  const range = clock && actionsPerPeriod(definition, clock.variable, state, session.pending?.text ?? '');
  return range ? { actionLimit: range.to, finishedActions: actionsSinceTimeMoved(clock, session.turns) - 1 } : null;
}

function writtenTexts(rule: Reaction | Rule): unknown[] {
  if ('then' in rule) return rule.then.map(effect => (effect.type === 'set' ? effect.value : effect.event['message']));
  return rule.actions.flatMap(action => Object.entries(action).flatMap(([key, value]) => (key === 'message' || key === 'content' ? [value] : [])));
}

export function rulesWriting({ rules, reactions = [] }: WorldDefinition, text: string): string[] {
  return [...reactions, ...rules].filter(rule => writtenTexts(rule).includes(text)).map(rule => rule.id);
}

export function directiveTargets(directives: readonly string[]): string[] {
  return [...new Set(directives.flatMap(text => parser.parse(text).effects.map(({ variableId }) => variableId.split(/[.[]/u)[0] ?? variableId)))];
}

function shownConditions(conditions: readonly Condition[], logic: 'all' | 'any'): string {
  return conditions.map(({ variableId, operator, value }) => `${variableId} ${operator} ${JSON.stringify(value)}`).join(logic === 'any' ? ' 또는 ' : ' 그리고 ');
}

function outline(rule: Reaction | Rule): Omit<Reaction, 'then'> & { gives: string[] } {
  if ('then' in rule) {
    return { ...rule, gives: rule.then.map(effect => (effect.type === 'set' ? effect.path : effect.event.type)) };
  }
  const { trigger, actions, ...rest } = rule as Rule & Partial<Omit<Reaction, 'then' | 'when'>>;
  return {
    priority: 0, enabled: true, conditionLogic: 'all', ...rest,
    when: { eventType: trigger.variableId ? `${trigger.type}:${trigger.variableId}` : trigger.type },
    gives: actions.map(action => (action.type === 'modify-variable' ? action.variableId : action.type)),
  };
}

type RuleOutline = ReturnType<typeof outline>;

function rulesWithConditionsMet(session: RoleplaySession, rules: readonly RuleOutline[], turns: readonly SavedTurn[], sources: CardSources): Set<string>[] {
  const { definition } = session.world;
  const labels = labelsOf(session, screenOf(session, sources.latestWorlds, sources.cardHistory));
  const survival = survivalState(session) ?? null;
  const evaluator = new ReactionEvaluator(() => 0);
  const probes = rules.map(({ id, name, conditions, conditionLogic, stopConditions, worldbookId, priority }): Reaction => ({
    id, name, conditions, conditionLogic, priority, enabled: true, when: { eventType: 'turn:complete' }, then: [],
    ...(stopConditions ? { stopConditions } : {}), ...(worldbookId ? { worldbookId } : {}),
  }));
  return turns.map(turn => {
    const { ruleState, ...state } = engineState(session, survival, labels, turn);
    const manager = new GameStateManager(definition, {
      ...state, ...(ruleState ? { ruleState: { ...ruleState, cooldowns: {}, fireCounts: {}, disabledRules: [] } } : {}),
    });
    const { firedIds } = runReactionChain(evaluator, manager, [buildTurnCompleteEvent(state.turnCount)], probes, [],
      definition.worldbooks ? { worldbooks: definition.worldbooks } : undefined);
    return new Set(firedIds);
  });
}

function shownWhen({ eventType, match = {} }: Reaction['when']): string {
  return [eventType, ...Object.values(match).map(({ value }) => String(value))].join(':');
}

export function ruleFacts(session: RoleplaySession, turns: readonly SavedTurnFacts[], sources: CardSources = {}): RuleFacts[] {
  const { rules, reactions = [] } = session.world.definition;
  const outlines = [...reactions, ...rules].map(outline);
  const met = rulesWithConditionsMet(session, outlines, session.turns, sources);
  const now = lastTurn(session).checkpoint.rules;
  const nextTurn = session.turns.length;
  return outlines.map((rule): RuleFacts => {
    const { id, name, when, conditions, conditionLogic, gives, chance = null, cooldownTurns = null, maxFireCount = null, enabled } = rule;
    const fired = now && (now.fireCounts[id] ?? 0);
    const freeFrom = now?.cooldowns[id];
    const isCooling = freeFrom !== undefined && freeFrom > nextTurn;
    const blockedNow: RuleBlock | null = !enabled ? 'off'
      : now?.disabledRules.includes(id) ? 'turned-off-in-story'
        : maxFireCount !== null && (fired ?? 0) >= maxFireCount ? 'fire-limit'
          : isCooling ? 'cooldown'
            : met.at(-1)?.has(id) ? null : 'conditions';
    return {
      id, name, when: shownWhen(when), needs: shownConditions(conditions, conditionLogic), gives, chance, cooldownTurns, maxFireCount, fired,
      firedTurns: turns.filter(turn => turn.fired?.includes(id)).map(({ turn }) => turn),
      conditionsMetTurns: met.filter(ids => ids.has(id)).length,
      blockedNow, freeFromTurn: isCooling ? freeFrom : null,
    };
  });
}

export function comparedWithLatestCard(session: RoleplaySession, { latestWorlds = [], cardHistory }: CardSources): CardComparison | null {
  const match = matchShipped(session.world, latestWorlds, cardHistory);
  if (!match) return null;
  const idsOf = ({ rules, reactions = [] }: WorldDefinition) => [...reactions, ...rules].map(({ id }) => id);
  const own = new Set(idsOf(session.world.definition));
  return { isSameContent: match.sameContent, rulesOnlyInLatestCard: idsOf(match.shipped.definition).filter(id => !own.has(id)) };
}

export interface DueGuide {
  kind: 'context' | 'directive';
  rules: string[];
  text: string;
}

export function guidesDueAfter(session: RoleplaySession, turnIndex: number, facts: readonly SavedTurnFacts[]): DueGuide[] {
  const turn = session.turns[turnIndex];
  if (!turn) return [];
  const { context, rules } = turn.checkpoint;
  const { definition } = session.world;
  const writers = (text: string) => {
    const candidates = rulesWriting(definition, text);
    const fired = candidates.filter(id => facts[turnIndex]?.fired?.includes(id));
    return fired.length ? fired : candidates;
  };
  const directives: Directive[] = rules?.activeDirectives ?? [];
  return [
    ...context.map((text): DueGuide => ({ kind: 'context', rules: writers(text), text })),
    ...directives.map(({ content }): DueGuide => ({ kind: 'directive', rules: rulesWriting(definition, content), text: content })),
  ];
}

export function nextPromptReports(session: RoleplaySession, options: PromptOptions, limits: readonly number[]): PromptReport[] {
  const isWaiting = session.pending !== null && session.problem === null;
  const text = session.pending?.text ?? lastTurn(session).playerText ?? DEFAULT_ACTION;
  const waiting = isWaiting ? session : beginTurn({ ...session, pending: null, problem: null }, {
    text, clientMessageId: DRY_RUN_MESSAGE, now: session.updatedAt,
  });
  const reports: PromptReport[] = [];
  for (const maxChars of limits) {
    const previous = reports.at(-1);
    if (previous && previous.chars <= maxChars) continue;
    reports.push(writeActorPrompt(waiting, { ...options, maxChars }).report());
  }
  return reports;
}

export type RecordBranch = 'current' | 'waiting' | 'other-attempt' | 'discarded';

export interface SentTurn {
  revision: number;
  baseTurnId: number;
  messageId: string;
}

export function branchOf(session: RoleplaySession, { revision, baseTurnId, messageId }: SentTurn): RecordBranch {
  const { turns, pending, problem } = session;
  if (turns.some(turn => turn.revision === revision)) return 'current';
  if (pending && problem === null && session.revision === revision) return 'waiting';
  const base = turns.findIndex(turn => turn.id === baseTurnId);
  if (base < 0) return 'discarded';
  const following = base === turns.length - 1 ? pending?.clientMessageId : turns[base + 1]?.clientMessageId;
  return following === messageId ? 'other-attempt' : 'discarded';
}

