import type { EngineValue, GameState, Reaction, Rule, Variable, WorldDefinition } from '../vendor/yumina-engine/engine.js';
import { isAiReadable, isAiWritable } from '../vendor/yumina-engine/engine.js';
import { runEngine, valuesAfterEachDirective, type EngineInput, type EngineTurn } from './engine';
import type { WorldPresentation } from './presentation';
import { rawValue } from './raw-values';
import type { Checkpoint } from './session';
import { shownPeriod, type StoryClock } from './story-time';

type Variables = Record<string, EngineValue>;
type CardRule = Reaction | Rule;

const CONFIRM = '고쳤든 그대로 두었든 다시 제출할 때는 directivesChecked: true를 반드시 함께 넣으세요. 넣으면 다시 묻지 않고 저장합니다.';

export interface CycleCount {
  rule: CardRule;
  clock: StoryClock;
  arrival: EngineValue;
  count: Variable;
  isRising: boolean;
}

export type CountQuestionReason = 'other-value' | 'written-early' | 'written-again';

export interface CountQuestion {
  variable: string;
  clock: string;
  reason: CountQuestionReason;
  before: number;
  byRule: number;
  written: number;
}

export interface AutoValuePlan {
  definition: WorldDefinition;
  leftToRules: ReadonlySet<string>;
  asked: { question: CountQuestion; problem: string }[];
}

interface Sum {
  variableId: string;
  isRising: boolean;
}

function isCertain(rule: CardRule): boolean {
  const { enabled = true, chance = 100 } = rule as Partial<Reaction>;
  return enabled && chance >= 100;
}

function sumsOf(rule: CardRule): Sum[] {
  const effects = 'then' in rule
    ? rule.then.flatMap(effect => (effect.type === 'set' ? [{ ...effect, variableId: effect.path }] : []))
    : rule.actions.flatMap(action => (action.type === 'modify-variable' ? [action] : []));
  return effects.flatMap(({ variableId, operation, value }) =>
    (operation === 'add' || operation === 'subtract') && typeof value === 'number' && value !== 0
      ? [{ variableId, isRising: (operation === 'add') === (value > 0) }] : []);
}

function watchedVariable(rule: CardRule): EngineValue | undefined {
  if (!('then' in rule)) return rule.trigger.type === 'state-change' ? rule.trigger.variableId : undefined;
  const { eventType, match } = rule.when;
  const watched = match?.['variableId'];
  return eventType === 'state:changed' && watched?.operator === 'eq' ? watched.value : undefined;
}

function rulesOf({ reactions = [], rules }: WorldDefinition): CardRule[] {
  return [...reactions, ...rules].filter(isCertain);
}

export function cycleCounts(definition: WorldDefinition, labels: WorldPresentation | undefined): CycleCount[] {
  const variableNamed = (id: EngineValue | undefined) => definition.variables.find(variable => variable.id === id);
  return rulesOf(definition).flatMap(rule => {
    const clock = variableNamed(watchedVariable(rule));
    const arrival = rule.conditions.find(({ variableId, operator }) => variableId === clock?.id && operator === 'eq')?.value;
    if (!clock || arrival === undefined || (rule as Partial<Reaction>).conditionLogic === 'any') return [];
    return sumsOf(rule).flatMap(({ variableId, isRising }): CycleCount[] => {
      const count = variableNamed(variableId);
      return count?.type === 'number' && count !== clock ? [{ rule, clock: { variable: clock, labels }, arrival, count, isRising }] : [];
    });
  });
}

function timesSum(rule: CardRule, id: string, share: number): CardRule {
  const timesValue = <Item extends { value: EngineValue }>(item: Item): Item[] =>
    share === 0 ? [] : [typeof item.value === 'number' ? { ...item, value: item.value * share } : item];
  return 'then' in rule
    ? { ...rule, then: rule.then.flatMap(effect => (effect.type === 'set' && effect.path === id ? timesValue(effect) : [effect])) }
    : { ...rule, actions: rule.actions.flatMap(action => (action.type === 'modify-variable' && action.variableId === id ? timesValue(action) : [action])) };
}

function sumAtTurnEnd(rule: CardRule, { clock, count }: CycleCount): Reaction {
  const { id, name, conditions, trigger: _trigger, actions = [], then: effects = [], ...limits } = rule as Partial<Rule & Reaction> & CardRule;
  const then = [
    ...effects.filter(effect => effect.type === 'set' && effect.path === count.id),
    ...actions.flatMap((action): Reaction['then'] => {
      if (action.type !== 'modify-variable' || action.variableId !== count.id) return [];
      const { type: _type, variableId: path, ...sum } = action;
      return [{ type: 'set', path, ...sum }];
    }),
  ];
  return {
    priority: 0, enabled: true, conditionLogic: 'all', ...limits, id, name, then, when: { eventType: 'turn:complete' },
    conditions: conditions.filter(({ variableId }) => variableId !== clock.variable.id),
  };
}

function withRule(definition: WorldDefinition, id: string, change: (rule: CardRule) => CardRule): WorldDefinition {
  const changed = [...definition.reactions ?? [], ...definition.rules].map(rule => (rule.id === id ? change(rule) : rule));
  return {
    ...definition,
    reactions: changed.filter((rule): rule is Reaction => 'then' in rule),
    rules: changed.filter((rule): rule is Rule => !('then' in rule)),
  };
}

function numberIn(variables: Variables | undefined, id: string): number {
  const value = variables?.[id];
  return typeof value === 'number' ? value : 0;
}

function changeByRule(definition: WorldDefinition, state: GameState, cycle: CycleCount, variables: Variables): number {
  const { ruleState, ...rest } = state;
  const { state: next } = runEngine({ ...definition, rules: [], reactions: [sumAtTurnEnd(cycle.rule, cycle)] }, {
    ...rest, variables, ...(ruleState ? { ruleState: { ...ruleState, cooldowns: {}, fireCounts: {} } } : {}),
  }, { random: () => 0, turn: { directives: [], playerText: '', actorText: '' } });
  return numberIn(next.variables, cycle.count.id) - numberIn(variables, cycle.count.id);
}

function pastOf({ rule, clock, arrival }: CycleCount, past: readonly Checkpoint[]) {
  const firedAt = (at: number) => past[at]?.rules?.fireCounts[rule.id] ?? 0;
  const isArrivedAt = (at: number) => {
    const saved = past[at]?.variables[clock.variable.id];
    return saved !== undefined && rawValue(clock.variable, saved, clock.labels) === arrival;
  };
  const last = past.length - 1;
  let settled = last;
  while (settled > 0 && !isArrivedAt(settled) && firedAt(settled) <= firedAt(settled - 1)) settled -= 1;
  let beforeRun = last;
  while (beforeRun >= 0 && isArrivedAt(beforeRun)) beforeRun -= 1;
  return { settled, isCountedHere: isArrivedAt(last) && firedAt(last) > firedAt(Math.max(0, beforeRun)) };
}

function isWrittenAhead(definition: WorldDefinition, state: GameState, cycle: CycleCount, past: readonly Checkpoint[]): boolean {
  const { settled } = pastOf(cycle, past);
  const countAt = (at: number) => numberIn(past[at]?.variables, cycle.count.id);
  let changedAt = past.length - 1;
  while (changedAt > settled && countAt(changedAt) === countAt(changedAt - 1)) changedAt -= 1;
  const start = past[changedAt - 1]?.variables;
  return changedAt > settled && start !== undefined &&
    countAt(changedAt) - countAt(changedAt - 1) === changeByRule(definition, state, cycle, { ...state.variables, ...start });
}

function shownArrival({ clock, arrival }: CycleCount): string {
  return shownPeriod(clock, arrival);
}

function countRule(cycle: CycleCount): string {
  const { clock, count, isRising } = cycle;
  return `${count.id}(${count.name}): ${clock.variable.id} 값이 ${shownArrival(cycle)}으로 바뀌면 카드의 규칙이 자동으로 한 번 ${isRising ? '올립니다' : '내립니다'}.`;
}

export interface CountRuleText {
  variable: string;
  clock: string;
  text: string;
}

export function countRulesToTell(definition: WorldDefinition, state: GameState, labels: WorldPresentation | undefined): CountRuleText[] {
  return cycleCounts(definition, labels).filter(({ rule, count }) =>
    (rule as Partial<Reaction>).worldbookId === undefined && !state.ruleState?.disabledRules.includes(rule.id) &&
    isAiReadable(count, state, definition.worldbooks) && isAiWritable(count, state, definition.worldbooks))
    .map(cycle => ({ variable: cycle.count.id, clock: cycle.clock.variable.id, text: countRule(cycle) }));
}

function problemText(cycle: CycleCount, { reason, before, byRule, written }: CountQuestion): string {
  const { id } = cycle.count;
  const clockId = cycle.clock.variable.id;
  const arrival = shownArrival(cycle);
  const details = {
    'other-value': [
      `이번 답에서는 규칙만으로 ${before}에서 ${byRule}이(가) 되는데, directives에 적은 값은 ${written}입니다.`,
      `한 번만 지났으면 ${id} 지시문을 빼세요.`,
      `장면에서 정말 그보다 더 지났으면 도착한 값을 [${id}: set 숫자]로 쓰세요. 규칙은 그 위에 더하지 않습니다. 규칙보다 덜 간 값은 저장하지 않고 ${byRule}(으)로 둡니다.`,
    ],
    'written-early': [
      `이번 답에서는 ${clockId}이(가) ${arrival}이(가) 되지 않는데 directives가 ${before}에서 ${written}(으)로 바꿉니다.`,
      `지금 ${arrival}이(가) 되는 장면이면 ${id} 지시문을 빼고 [${clockId}: set ${JSON.stringify(cycle.arrival)}]를 쓰세요. 아직이면 빼기만 하세요.`,
      `장면에서 한 바퀴가 통째로 지났으면 ${id} 지시문을 빼고, 지나온 ${clockId} 값을 순서대로 모두 쓰세요.`,
      `그대로 두면 다가오는 ${arrival}의 몫을 미리 적은 것으로 보고, 그때는 자동으로 바꾸지 않습니다.`,
    ],
    'written-again': [
      `지금의 ${arrival}이(가) 될 때 이미 바뀌어 ${before}입니다. directives대로면 한 번 더 바뀌어 ${written}이(가) 됩니다.`,
      `같은 ${arrival}이면 ${id} 지시문을 빼세요. 한 바퀴가 지나 다음 ${arrival}이(가) 된 장면이면 그대로 두세요.`,
    ],
  } satisfies Record<CountQuestionReason, string[]>;
  return [`자동 값: ${countRule(cycle)} 직접 쓰지 않는 값입니다.`, ...details[reason], CONFIRM].join(' ');
}

function isFurther(written: number, byRule: number, before: number): boolean {
  return byRule === before || (written - byRule) * (byRule - before) > 0;
}

function arrivalsIn({ clock, arrival }: CycleCount, start: EngineValue | undefined, steps: readonly Variables[]) {
  const passed = [start, ...steps.map(values => values[clock.variable.id])];
  const times = passed.filter((value, at) => at > 0 && value === arrival && passed[at - 1] !== arrival).length;
  const isArrivedNow = passed.at(-1) === arrival;
  return { times, isArrivedNow, isMissedByRule: times > 0 && (!isArrivedNow || start === arrival) };
}

export function planAutoValues(definition: WorldDefinition, state: GameState, input: Omit<EngineInput, 'random' | 'turn'> & {
  turn: EngineTurn;
  labels: WorldPresentation | undefined;
  past: readonly Checkpoint[];
}): AutoValuePlan {
  const { turn, labels, past, ...engineInput } = input;
  const cycles = cycleCounts(definition, labels);
  const sums = new Set(rulesOf(definition).flatMap(sumsOf).map(({ variableId }) => variableId));
  const watched = [...new Set([...sums, ...cycles.map(({ clock }) => clock.variable.id)])];
  const steps = watched.length ? valuesAfterEachDirective(definition, state, turn, input.rawValue, watched) : [];
  const last = steps.at(-1) ?? {};
  const isWritten = (id: string) => typeof last[id] === 'number' && last[id] !== state.variables[id];
  const leftToRules = new Set<string>();
  const asked: AutoValuePlan['asked'] = [];
  let planned = definition;

  const afterRules = (id: string) => {
    const certain = { ...planned, reactions: planned.reactions?.filter(isCertain) ?? [] };
    const { state: next } = runEngine(certain, state, {
      ...engineInput, turn, random: () => 0, leftToRules: new Set([...leftToRules, id]),
    });
    return numberIn(next.variables, id);
  };

  for (const cycle of cycles) {
    const { id } = cycle.count;
    const before = numberIn(state.variables, id);
    const written = numberIn(last, id);
    const { times, isArrivedNow, isMissedByRule } = arrivalsIn(cycle, state.variables[cycle.clock.variable.id], steps);
    const ask = (reason: CountQuestionReason, byRule: number) => {
      const question: CountQuestion = { variable: id, clock: cycle.clock.variable.id, reason, before, byRule, written };
      asked.push({ question, problem: problemText(cycle, question) });
    };
    if (times === 0) {
      if (!isWritten(id) || written - before !== changeByRule(definition, state, cycle, state.variables)) continue;
      if (!isArrivedNow) ask('written-early', before);
      else if (pastOf(cycle, past).isCountedHere) ask('written-again', before);
      continue;
    }
    const isAhead = isWrittenAhead(definition, state, cycle, past);
    const share = isAhead ? times - 1 : times;
    if (share !== 1) planned = withRule(planned, cycle.rule.id, rule => timesSum(rule, id, share));
    if (isMissedByRule) planned = withRule(planned, cycle.rule.id, rule => sumAtTurnEnd(rule, cycle));
    if (!isWritten(id)) continue;
    const byRule = afterRules(id);
    if (byRule === written) {
      leftToRules.add(id);
      continue;
    }
    if (byRule !== before || isAhead) ask('other-value', byRule);
    if (isFurther(written, byRule, before)) planned = withRule(planned, cycle.rule.id, rule => timesSum(rule, id, 0));
    else leftToRules.add(id);
  }

  const counted = new Set(cycles.map(({ count }) => count.id));
  for (const id of sums) {
    if (!counted.has(id) && isWritten(id) && afterRules(id) === last[id]) leftToRules.add(id);
  }
  return { definition: planned, leftToRules, asked };
}
