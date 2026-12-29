import type { EngineValue, GameState, WorldDefinition } from '../vendor/yumina-engine/engine.js';
import { countRulesToTell } from './auto-values';
import { howToWrite } from './directive-problems';
import type { SavedTurn } from './session';
import { periodOf, shownPeriod, turnsInLastRun, type StoryClock } from './story-time';
import { dayVariableId } from './survival';
import { actionsPerPeriod, type ActionRange } from './time-rule';

type Variables = Record<string, EngineValue>;

export interface TimeQuestion {
  variable: string;
  value: string;
  actions: number;
  limit: number;
}

function momentOf(clock: StoryClock, variables: Variables): string {
  return JSON.stringify([periodOf(clock, variables[clock.variable.id]), variables[dayVariableId] ?? null]);
}

export function actionsSinceTimeMoved(clock: StoryClock, turns: readonly SavedTurn[]): number {
  return turnsInLastRun(turns.map(turn => momentOf(clock, turn.checkpoint.variables)));
}

export function timeQuestionFor(clock: StoryClock, { definition, turns, playerText, before, after }: {
  definition: WorldDefinition;
  turns: readonly SavedTurn[];
  playerText: string;
  before: GameState;
  after: GameState;
}): { question: TimeQuestion; problem: string } | null {
  if (momentOf(clock, before.variables) !== momentOf(clock, after.variables)) return null;
  const range = actionsPerPeriod(definition, clock.variable, before, playerText);
  const actions = actionsSinceTimeMoved(clock, turns);
  if (!range || actions <= range.to) return null;
  const current = before.variables[clock.variable.id];
  const question = { variable: clock.variable.id, value: shownPeriod(clock, current), actions, limit: range.to };
  const counts = countRulesToTell(definition, before, clock.labels).filter(rule => rule.clock === clock.variable.id).map(({ text }) => text);
  return { question, problem: problemText(clock, question, range, current, counts) };
}

function problemText(
  clock: StoryClock, { value, actions }: TimeQuestion, range: ActionRange, current: EngineValue | undefined, counts: readonly string[],
): string {
  return [
    `시간: 지금 시간대는 ${value}이고, 이 시간대가 된 뒤 플레이어의 행동은 이번까지 ${actions}번입니다. 이번 답을 적용해도 시간대는 그대로입니다.`,
    `카드의 시간 규칙에 적힌 한 시간대의 길이는 플레이어의 행동 ${range.from}~${range.to}번입니다. 중요한 사건 같은 다른 조건은 <규칙>에 적힌 대로 보세요.`,
    '장면을 이 규칙과 견주어 직접 정하세요.',
    `넘길 때라면 시간이 흐른 것을 장면에 쓰고 그 지시문을 directives에 넣으세요. ${howToWrite(clock.variable, current, clock.labels)} 밀렸어도 여러 단계를 건너뛰지 마세요.`,
    ...(counts.length ? [`${counts.join(' ')} 이런 값은 함께 쓰지 마세요.`] : []),
    '아직 아니라면 시간대는 그대로 두고 다시 내세요.',
    '어느 쪽이든 다시 제출할 때는 directivesChecked: true를 반드시 함께 넣으세요. 넣으면 시간대가 그대로여도 다시 묻지 않고 저장합니다.',
  ].join(' ');
}
