import {
  GameStateManager, ReactionEvaluator, ResponseParser, buildMessageAIEvent, buildMessageUserEvent,
  buildSessionStartEvent, buildStateChangedEvent, buildTurnCompleteEvent, isAiWritable, runReactionChain,
  applyWorldbookSwitches, matchWorldbookSwitches,
} from '../vendor/yumina-engine/engine.js';
import type { Effect, EngineValue, GameState, Variable, WorldDefinition } from '../vendor/yumina-engine/engine.js';
import { record, safeJson, safeKey } from './data';
import { withTalliedSums } from './tally-rules';
import { validValue } from './world';
import type { BoundedVariable } from './world';

export interface RejectedDirective {
  text: string;
  reason: 'syntax' | 'unknown-variable' | 'read-only' | 'invalid-value' | 'once-true';
  variableId?: string;
}

export interface SurvivalLedger {
  countId: string;
  reconcile(values: Record<string, EngineValue>): Record<string, EngineValue>;
  recordsFor(values: Record<string, EngineValue>): Effect[];
}

const parser = new ResponseParser();

export function withWorldbookSwitches(world: WorldDefinition, state: GameState, action: string): GameState {
  const rules = state.ruleState;
  if (!rules || !world.worldbooks?.length) return state;
  const switches = matchWorldbookSwitches(world.worldbooks, action, rules.toggledWorldbooks);
  return {
    ...state, ruleState: { ...rules, toggledWorldbooks: applyWorldbookSwitches(rules.toggledWorldbooks, switches) },
  };
}

function operandFits({ operation, value }: Effect, old: EngineValue): boolean {
  switch (operation) {
    case 'set': return true;
    case 'add': case 'subtract': case 'multiply': return typeof old === 'number' && typeof value === 'number';
    case 'toggle': return typeof old === 'boolean';
    case 'append': return typeof old === 'string' && typeof value === 'string';
    case 'merge': return record(old) && record(value);
    case 'push': return Array.isArray(old);
    case 'delete':
      return Array.isArray(old) ? typeof value === 'number' && Object.hasOwn(old, value) : record(old) && typeof value === 'string' && Object.hasOwn(old, value);
  }
}

function sameShape(value: EngineValue, old: EngineValue): boolean {
  return typeof value === typeof old && Array.isArray(value) === Array.isArray(old);
}

function pathOf(effect: Effect): string[] {
  return effect.variableId.replace(/\[(\d+)\]/g, '.$1').split('.');
}

function applyEffect(
  world: WorldDefinition, manager: GameStateManager, variable: Variable, effect: Effect,
): RejectedDirective['reason'] | null {
  const old = manager.get(variable.id);
  const [, ...path] = pathOf(effect);
  if (old === undefined) return 'unknown-variable';
  if (effect.valueRef !== undefined || !safeJson(effect.value) || !path.every(safeKey)) return 'invalid-value';
  if (variable.onceTrue && old === true && (effect.operation === 'toggle' || effect.value !== true)) return 'once-true';
  if (!path.length && !operandFits(effect, old)) return 'invalid-value';
  const trial = new GameStateManager(world, manager.getSnapshot());
  trial.applyEffects([effect]);
  const value = trial.get(variable.id);
  const isSame = JSON.stringify(value) === JSON.stringify(old);
  if (value === undefined || !validValue(variable, value) || (typeof old === 'object' && !sameShape(value, old)) ||
      (isSame && effect.operation === 'set' && typeof effect.value !== typeof old && !path.length) ||
      (isSame && path.length > 0 && effect.operation !== 'set' && effect.operation !== 'merge')) return 'invalid-value';
  manager.applyEffects([effect]);
  return null;
}

export type RawValue = (variable: Variable, value: EngineValue, current: EngineValue | undefined) => EngineValue;

function withRawValue(variable: Variable, effect: Effect, current: EngineValue | undefined, rawValue: RawValue | undefined): Effect {
  return rawValue && effect.operation === 'set' && effect.variableId === variable.id
    ? { ...effect, value: rawValue(variable, effect.value, current) } : effect;
}

function applyDirectives(
  world: WorldDefinition, manager: GameStateManager, directives: readonly string[], rawValue: RawValue | undefined,
  onEffect: () => void = () => {},
): RejectedDirective[] {
  const rejected: RejectedDirective[] = [];
  for (const text of directives) {
    const { effects, unapplied } = parser.parse(text);
    if (!effects.length || unapplied?.length) rejected.push({ text, reason: 'syntax' });
    for (const effect of effects) {
      const variableId = pathOf(effect)[0] ?? '';
      const variable = world.variables.find(item => item.id === variableId);
      const reason = !variable ? 'unknown-variable'
        : !isAiWritable(variable, manager.getSnapshot(), world.worldbooks) ? 'read-only'
          : applyEffect(world, manager, variable, withRawValue(variable, effect, manager.get(variable.id), rawValue));
      if (reason) rejected.push({ text, reason, variableId });
      else onEffect();
    }
  }
  return rejected;
}

function applyRecords(world: WorldDefinition, manager: GameStateManager, effects: readonly Effect[]): void {
  for (const effect of effects) {
    const variable = world.variables.find(item => item.id === effect.variableId);
    if (variable) applyEffect(world, manager, variable, effect);
  }
}

export interface EngineTurn {
  directives: readonly string[];
  playerText: string;
  actorText: string;
}

function managerFor(world: WorldDefinition, state: GameState, turn: EngineTurn | undefined): GameStateManager {
  const manager = new GameStateManager(world, turn ? withWorldbookSwitches(world, state, turn.playerText) : state);
  if (turn) manager.expireDirectives(state.turnCount);
  return manager;
}

export function valuesAfterEachDirective(
  world: WorldDefinition, state: GameState, turn: EngineTurn, rawValue: RawValue | undefined, ids: readonly string[],
): Record<string, EngineValue>[] {
  const manager = managerFor(world, state, turn);
  const values: Record<string, EngineValue>[] = [];
  applyDirectives(world, manager, turn.directives, rawValue, () => {
    values.push(Object.fromEntries(ids.flatMap(id => {
      const value = manager.get(id);
      return value === undefined ? [] : [[id, value]];
    })));
  });
  return values;
}

function restoreValues(manager: GameStateManager, variables: Record<string, EngineValue>, ids: ReadonlySet<string>): void {
  for (const id of ids) {
    const value = variables[id];
    if (value !== undefined) manager.applyEffects([{ variableId: id, operation: 'set', value }]);
  }
}

export interface EngineInput {
  random: () => number;
  turn?: EngineTurn;
  survival?: SurvivalLedger | undefined;
  rawValue?: RawValue | undefined;
  leftToRules?: ReadonlySet<string> | undefined;
}

export function runEngine(world: WorldDefinition, state: GameState, input: EngineInput) {
  const turn = input.turn;
  const manager = managerFor(world, state, turn);
  const survival = input.survival;
  const rejected = turn ? applyDirectives(world, manager, turn.directives, input.rawValue) : [];
  if (input.leftToRules) restoreValues(manager, state.variables, input.leftToRules);
  if (survival) {
    applyRecords(world, manager, survival.recordsFor(manager.getSnapshot().variables));
    const { variables } = manager.getSnapshot();
    const reconciled = survival.reconcile(variables);
    const count = reconciled[survival.countId];
    if (reconciled !== variables && typeof count === 'number') {
      manager.applyEffects([{ variableId: survival.countId, operation: 'set', value: count }]);
    }
  }
  manager.recomputeFormulas();
  const events = turn ? [
    buildMessageUserEvent(turn.playerText), buildMessageAIEvent(turn.actorText), buildTurnCompleteEvent(state.turnCount),
  ] : [buildSessionStartEvent()];
  for (const [id, from] of Object.entries(state.variables)) {
    const to = manager.get(id);
    if (to !== undefined && JSON.stringify(from) !== JSON.stringify(to)) events.push(buildStateChangedEvent(id, from, to));
  }
  const evaluator = new ReactionEvaluator(() => {
    const value = input.random();
    if (!(value >= 0 && value < 1)) throw new Error('난수는 0 이상 1 미만이어야 합니다.');
    return value;
  });
  const tallied = withTalliedSums(world, manager.getSnapshot().variables);
  const rules = runReactionChain(evaluator, manager, events, tallied.reactions ?? [], tallied.rules,
    world.worldbooks ? { worldbooks: world.worldbooks } : undefined);
  const next = manager.getSnapshot();
  if (survival) next.variables = survival.reconcile(next.variables);
  for (const variable of world.variables as BoundedVariable[]) {
    const list = next.variables[variable.id];
    if (variable.maxItems !== undefined && Array.isArray(list)) next.variables[variable.id] = list.slice(-variable.maxItems);
    if (!validValue(variable, next.variables[variable.id])) throw new Error(`규칙이 허용되지 않는 값을 만들었습니다 (${variable.id}).`);
  }
  return { state: next, rejected, rules };
}
