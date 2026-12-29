import type { Effect, EngineValue, GameState, Reaction, Variable, WorldDefinition } from '../vendor/yumina-engine/engine.js';
import { isAiWritable } from '../vendor/yumina-engine/engine.js';
import { allRules, changeRules, isCertain, variableEffects, watchedVariable, type CardRule, type VariableEffect } from './card-rules';

type Variables = Record<string, EngineValue>;
type Condition = Reaction['conditions'][number];

export interface TallyRule {
  rule: CardRule;
  tally: Variable;
}

function runsWheneverItMatches(rule: CardRule): boolean {
  const { cooldownTurns, maxFireCount, stopConditions = [], conditionLogic } = rule as Partial<Reaction>;
  return isCertain(rule) && !cooldownTurns && maxFireCount === undefined && !stopConditions.length && conditionLogic !== 'any';
}

function watchesOnlyTheVariable(rule: CardRule): boolean {
  return !('then' in rule) || Object.keys(rule.when.match ?? {}).length === 1;
}

function isAnyCount({ operator, value, ...rest }: Condition): boolean {
  if ('valueRef' in rest && rest.valueRef !== undefined || typeof value !== 'number') return false;
  switch (operator) {
    case 'gte': return value > 0 && value <= 1;
    case 'gt': return value >= 0 && value < 1;
    case 'neq': return value === 0;
    default: return false;
  }
}

function isReset({ operation, value, valueRef }: VariableEffect): boolean {
  return operation === 'set' && value === 0 && valueRef === undefined;
}

function isSum({ operation }: { operation?: string | undefined }): boolean {
  return operation === 'add' || operation === 'subtract';
}

export function tallyRules(definition: WorldDefinition): TallyRule[] {
  const numbers = new Map(definition.variables.filter(({ type }) => type === 'number').map(variable => [variable.id, variable]));
  const written = allRules(definition).flatMap(variableEffects).map(({ variableId }) => variableId);
  const isSteadyAmount = ({ value, valueRef }: VariableEffect) => valueRef === undefined
    ? typeof value === 'number'
    : numbers.has(valueRef) && !numbers.get(valueRef)?.formula && !written.includes(valueRef);

  return allRules(definition).flatMap((rule): TallyRule[] => {
    const tally = numbers.get(String(watchedVariable(rule)));
    if (!tally || !runsWheneverItMatches(rule) || !watchesOnlyTheVariable(rule)) return [];
    const { conditions } = rule;
    const effects = variableEffects(rule);
    const resets = effects.filter(({ variableId }) => variableId === tally.id);
    const sums = effects.filter(({ variableId }) => variableId !== tally.id);
    const isTally = conditions.length > 0 && conditions.every(condition => condition.variableId === tally.id && isAnyCount(condition)) &&
      resets.length === 1 && resets.every(isReset) && written.filter(id => id === tally.id).length === 1 &&
      sums.length > 0 && sums.every(sum => isSum(sum) && numbers.has(sum.variableId) && sum.valueRef !== tally.id && isSteadyAmount(sum));
    return isTally ? [{ rule, tally }] : [];
  });
}

function timesSums(rule: CardRule, count: number, variables: Variables): CardRule {
  const total = <Item extends { operation?: Effect['operation']; value: EngineValue; valueRef?: string }>(item: Item): Item => {
    const { valueRef, ...sum } = item;
    const amount = valueRef === undefined ? item.value : variables[valueRef];
    return isSum(item) && typeof amount === 'number' ? { ...sum, value: amount * count } as Item : item;
  };
  return 'then' in rule
    ? { ...rule, then: rule.then.map(effect => (effect.type === 'set' ? total(effect) : effect)) }
    : { ...rule, actions: rule.actions.map(action => (action.type === 'modify-variable' ? total(action) : action)) };
}

export function withTalliedSums(definition: WorldDefinition, variables: Variables): WorldDefinition {
  const counts = new Map(tallyRules(definition).flatMap(({ rule, tally }): [CardRule, number][] => {
    const count = variables[tally.id];
    return Number.isSafeInteger(count) && Number(count) > 1 ? [[rule, Number(count)]] : [];
  }));
  return counts.size ? changeRules(definition, rule => {
    const count = counts.get(rule);
    return count === undefined ? rule : timesSums(rule, count, variables);
  }) : definition;
}

export function tallyRulesToTell(definition: WorldDefinition, state: GameState): string[] {
  return tallyRules(definition).filter(({ rule, tally }) =>
    (rule as Partial<Reaction>).worldbookId === undefined && !state.ruleState?.disabledRules.includes(rule.id) &&
    isAiWritable(tally, state, definition.worldbooks))
    .map(({ tally: { id } }) => `한 장면에서 여러 개면 [${id}: add 1]을 개수만큼 따로 쓰세요. 네 개면 네 번입니다.`);
}
