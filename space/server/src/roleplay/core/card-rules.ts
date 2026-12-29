import type { EngineValue, Reaction, Rule, WorldDefinition } from '../vendor/yumina-engine/engine.js';

export type CardRule = Reaction | Rule;

export interface VariableEffect {
  variableId: string;
  operation: string;
  value: EngineValue;
  valueRef?: string | undefined;
}

export function isCertain(rule: CardRule): boolean {
  const { enabled = true, chance = 100 } = rule as Partial<Reaction>;
  return enabled && chance >= 100;
}

export function watchedVariable(rule: CardRule): EngineValue | undefined {
  if (!('then' in rule)) return rule.trigger.type === 'state-change' ? rule.trigger.variableId : undefined;
  const { eventType, match } = rule.when;
  const watched = match?.['variableId'];
  return eventType === 'state:changed' && watched?.operator === 'eq' ? watched.value : undefined;
}

export function variableEffects(rule: CardRule): VariableEffect[] {
  return 'then' in rule
    ? rule.then.flatMap(effect => (effect.type === 'set' && !effect.path.startsWith('@')
      ? [{ variableId: effect.path, operation: effect.operation ?? 'set', value: effect.value, valueRef: effect.valueRef }] : []))
    : rule.actions.flatMap(action => (action.type === 'modify-variable' ? [action] : []));
}

export function allRules({ reactions = [], rules }: WorldDefinition): CardRule[] {
  return [...reactions, ...rules];
}

export function changeRules(definition: WorldDefinition, change: (rule: CardRule) => CardRule): WorldDefinition {
  const changed = allRules(definition).map(change);
  return {
    ...definition,
    reactions: changed.filter((rule): rule is Reaction => 'then' in rule),
    rules: changed.filter((rule): rule is Rule => !('then' in rule)),
  };
}
