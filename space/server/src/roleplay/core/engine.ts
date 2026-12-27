import {
  GameStateManager, ReactionEvaluator, ResponseParser, buildMessageAIEvent, buildMessageUserEvent,
  buildSessionStartEvent, buildStateChangedEvent, buildTurnCompleteEvent, isAiWritable, runReactionChain,
  applyWorldbookSwitches, matchWorldbookSwitches,
} from '../vendor/yumina-engine/engine.js';
import type { Effect, EngineValue, GameState, Variable, WorldDefinition } from '../vendor/yumina-engine/engine.js';
import { safeJson } from './data';
import { validValue } from './world';
import type { BoundedVariable } from './world';

export interface RejectedDirective {
  text: string;
  reason: 'syntax' | 'unknown-variable' | 'read-only' | 'invalid-value' | 'out-of-range' | 'once-true';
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

function projectedValue(effect: Effect, old: EngineValue): unknown {
  const operand = effect.value;
  switch (effect.operation) {
    case 'set': return operand;
    case 'add': return typeof old === 'number' && typeof operand === 'number' ? old + operand : undefined;
    case 'subtract': return typeof old === 'number' && typeof operand === 'number' ? old - operand : undefined;
    case 'multiply': return typeof old === 'number' && typeof operand === 'number' ? old * operand : undefined;
    case 'toggle': return typeof old === 'boolean' ? !old : undefined;
    case 'append': return typeof old === 'string' && typeof operand === 'string' ? old + operand : undefined;
    case 'merge':
      return typeof old === 'object' && !Array.isArray(old) && typeof operand === 'object' &&
        operand !== null && !Array.isArray(operand) ? { ...old, ...operand } : undefined;
    case 'push': return Array.isArray(old) ? [...old, operand] : undefined;
    case 'delete':
      if (Array.isArray(old)) {
        return typeof operand === 'number' && Number.isInteger(operand) && operand >= 0 && operand < old.length
          ? old.filter((_, index) => index !== operand) : undefined;
      }
      return typeof old === 'object' && typeof operand === 'string' && Object.hasOwn(old, operand)
        ? Object.fromEntries(Object.entries(old).filter(([key]) => key !== operand)) : undefined;
  }
}

function checkValue(variable: Variable, effect: Effect, old: EngineValue, limitDelta: boolean): RejectedDirective['reason'] | null {
  if (effect.valueRef !== undefined || !safeJson(effect.value)) return 'invalid-value';
  let value = projectedValue(effect, old);
  if (effect.operation === 'set' && variable.type === 'json' && typeof value === 'string' && /^\s*[{[]/.test(value)) {
    try {
      value = JSON.parse(value);
    } catch {
      return 'invalid-value';
    }
  }
  if (variable.type === 'json' && typeof old === 'object' &&
      (value === null || typeof value !== 'object' || Array.isArray(value) !== Array.isArray(old))) return 'invalid-value';
  if (variable.type === 'number' && typeof old === 'number' && typeof value === 'number' &&
      (!validValue(variable, value) || (limitDelta && (value - old > (variable.deltaUp ?? Infinity) ||
        old - value > (variable.deltaDown ?? Infinity))))) return 'out-of-range';
  if (!validValue(variable, value)) return 'invalid-value';
  if (variable.onceTrue && old === true && value !== true) return 'once-true';
  return null;
}

function applyDirectives(
  world: WorldDefinition, manager: GameStateManager, directives: string[], survivorCountId?: string,
): RejectedDirective[] {
  const rejected: RejectedDirective[] = [];
  for (const text of directives) {
    const line = text.trim();
    let reason: RejectedDirective['reason'] | null = 'syntax';
    if (!line.includes('\n') && /^\[[^:\[\]]+:\s*[^\s][\s\S]*\]$/u.test(line)) {
      const parsed = parser.parse(line);
      const effect = parsed.effects[0];
      if (effect && parsed.effects.length === 1 && !parsed.cleanText.trim() && !parsed.unapplied?.length &&
          !parsed.audioEffects.length) {
        const variable = world.variables.find(item => item.id === effect.variableId);
        if (!variable) {
          reason = 'unknown-variable';
        } else if (!isAiWritable(variable, manager.getSnapshot(), world.worldbooks)) {
          reason = 'read-only';
        } else {
          const old = manager.get(variable.id);
          reason = old === undefined ? 'unknown-variable' : checkValue(variable, effect, old, variable.id !== survivorCountId);
          if (reason === null) manager.applyEffects([effect]);
        }
      }
    }
    if (reason) rejected.push({ text, reason });
  }
  return rejected;
}

function applyRecords(world: WorldDefinition, manager: GameStateManager, effects: readonly Effect[]): void {
  for (const effect of effects) {
    const variable = world.variables.find(item => item.id === effect.variableId);
    const old = variable && manager.get(variable.id);
    if (variable && old !== undefined && checkValue(variable, effect, old, false) === null) manager.applyEffects([effect]);
  }
}

export function runEngine(world: WorldDefinition, state: GameState, input: {
  random: () => number;
  turn?: { directives: string[]; playerText: string; actorText: string };
  survival?: SurvivalLedger | undefined;
}) {
  const turn = input.turn;
  const manager = new GameStateManager(world, turn ? withWorldbookSwitches(world, state, turn.playerText) : state);
  if (turn) manager.expireDirectives(state.turnCount);
  const survival = input.survival;
  const rejected = turn ? applyDirectives(world, manager, turn.directives, survival?.countId) : [];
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
  const rules = runReactionChain(evaluator, manager, events, world.reactions ?? [], world.rules,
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
