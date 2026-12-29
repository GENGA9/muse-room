import type { Entry, EngineValue, GameState, Variable, WorldDefinition } from '../vendor/yumina-engine/engine.js';
import { isAiReadable, isAiWritable } from '../vendor/yumina-engine/engine.js';
import type { WorldPresentation } from './presentation';
import { rawValue } from './raw-values';
import type { SavedTurn } from './session';

const MAX_SHOWN_VALUE = 120;

export interface StoryClock {
  variable: Variable;
  labels: WorldPresentation | undefined;
}

function isSetByCard({ rules, reactions = [] }: WorldDefinition, id: string): boolean {
  return rules.some(rule => rule.actions.some(action => action.type === 'modify-variable' && action.variableId === id)) ||
    reactions.some(reaction => reaction.enabled && reaction.then.some(effect => effect.type === 'set' && effect.path === id));
}

export function storyClock(
  definition: WorldDefinition, presentation: WorldPresentation | undefined, labels: WorldPresentation | undefined, state: GameState,
): StoryClock | null {
  const id = (labels?.locations ?? presentation?.locations)?.timeVariable;
  const variable = definition.variables.find(item => item.id === id);
  if (!variable || isSetByCard(definition, variable.id) || !isAiReadable(variable, state, definition.worldbooks) ||
      !isAiWritable(variable, state, definition.worldbooks)) return null;
  return { variable, labels };
}

function shownWords({ labels, variable }: StoryClock): Record<string, string> {
  return labels?.stats?.[variable.id]?.valueMap ?? {};
}

export function periodOf(clock: StoryClock, saved: EngineValue | undefined): string {
  if (saved === undefined) return '';
  const raw = rawValue(clock.variable, saved, clock.labels);
  const words = shownWords(clock);
  return JSON.stringify(typeof raw === 'string' && Object.hasOwn(words, raw) ? words[raw] : raw);
}

export function shownPeriod(clock: StoryClock, saved: EngineValue | undefined): string {
  const raw = String(saved === undefined ? '' : rawValue(clock.variable, saved, clock.labels)).slice(0, MAX_SHOWN_VALUE);
  const words = shownWords(clock);
  const word = Object.hasOwn(words, raw) ? words[raw] : raw;
  return word === raw ? raw : `${raw}(${word})`;
}

export function turnsInLastRun(moments: readonly string[]): number {
  const turnsBack = [...moments].reverse().findIndex(moment => moment !== moments.at(-1));
  return turnsBack < 0 ? moments.length : turnsBack;
}

export function finishedTurnsInPeriod(turns: readonly SavedTurn[], clock: StoryClock): number {
  return Math.max(0, turnsInLastRun(turns.map(turn => periodOf(clock, turn.checkpoint.variables[clock.variable.id]))) - 1);
}

export function timeFacts(clock: StoryClock, turns: readonly SavedTurn[], value: EngineValue | undefined) {
  return {
    variable: clock.variable.id,
    value: typeof value === 'string' ? value.slice(0, MAX_SHOWN_VALUE) : value,
    finishedTurns: finishedTurnsInPeriod(turns, clock),
  };
}

export function tellsTime({ content }: Entry, { variable }: StoryClock): boolean {
  return [variable.id, variable.name].some(word => word.trim().length > 1 && content.includes(word));
}

export function unlistedPeriodProblem(
  clock: StoryClock, before: EngineValue | undefined, after: EngineValue | undefined,
): string | null {
  const { id, behaviorRules, updateHints, description } = clock.variable;
  const listed = Object.keys(shownWords(clock));
  if (!listed.length || typeof after !== 'string' || before === after || listed.includes(after) ||
      Object.values(shownWords(clock)).includes(after)) return null;
  const isDescribed = after.trim() !== '' && [behaviorRules, updateHints, description].some(text => text?.includes(after));
  return isDescribed ? null
    : `directives: ${id}의 새 값 ${JSON.stringify(after.slice(0, MAX_SHOWN_VALUE))}은(는) 카드에 없는 값입니다. ${listed.join(', ')} 가운데 하나를 [${id}: set "값"]으로 쓰세요.`;
}
