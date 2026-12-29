import type { EngineValue, GameState, Variable, WorldDefinition } from '../vendor/yumina-engine/engine.js';
import { isAiWritable } from '../vendor/yumina-engine/engine.js';
import type { RejectedDirective } from './engine';
import type { WorldPresentation } from './presentation';

const MAX_PROBLEMS = 8;
const MAX_QUOTED = 120;
const MAX_LISTED_VALUES = 12;

interface DirectiveContext {
  definition: WorldDefinition;
  state: GameState;
  labels: WorldPresentation | undefined;
}

function plainId(text: string): string {
  return text.toLowerCase().replace(/[\s_-]+/gu, '');
}

function writableVariables({ definition, state }: DirectiveContext): Variable[] {
  return definition.variables.filter(variable => isAiWritable(variable, state, definition.worldbooks));
}

function listedValues({ options, id, type }: Variable, labels: WorldPresentation | undefined): string[] {
  const values = options?.length ? options : type === 'string' ? Object.keys(labels?.stats?.[id]?.valueMap ?? {}) : [];
  return values.filter(value => value.trim()).slice(0, MAX_LISTED_VALUES);
}

export function howToWrite(variable: Variable, value: EngineValue | undefined, labels: WorldPresentation | undefined): string {
  const { id, type, min, max } = variable;
  switch (type) {
    case 'number': {
      const range = [min === undefined ? '' : `${min} 이상`, max === undefined ? '' : `${max} 이하`].filter(Boolean).join(' ');
      return `숫자로 [${id}: +1], [${id}: -1], [${id}: set 3]처럼 쓰세요.${range ? ` 범위는 ${range}입니다.` : ''}`;
    }
    case 'boolean': return `[${id}: set true]나 [${id}: set false]로 쓰세요.`;
    case 'json': return Array.isArray(value)
      ? `목록이니 [${id}: push "새 항목"], [${id}: delete 0], [${id}: set ["항목"]]처럼 큰따옴표를 쓴 JSON으로 적으세요. 없는 번호는 지울 수 없습니다.`
      : `[${id}.칸: set "값"]이나 [${id}: merge {"칸": "값"}]처럼 큰따옴표를 쓴 JSON으로 적으세요. 없는 칸은 지울 수 없습니다.`;
    case 'string': {
      const values = listedValues(variable, labels);
      return `글자 값이니 +1이나 add가 아니라 [${id}: set "값"]으로 새 값 전체를 쓰세요.${values.length ? ` 쓸 수 있는 값: ${values.join(', ')}.` : ''}`;
    }
  }
}

function meantVariable(text: string, variables: readonly Variable[]): Variable | undefined {
  const written = plainId(text);
  return variables.filter(({ id, name }) => [id, name].some(word => plainId(word) && written.includes(plainId(word))))
    .sort((left, right) => right.id.length - left.id.length)[0];
}

function adviceFor({ text, reason, variableId }: RejectedDirective, context: DirectiveContext): string {
  const { definition, state, labels } = context;
  const explain = (variable: Variable) => howToWrite(variable, state.variables[variable.id], labels);
  switch (reason) {
    case 'syntax': {
      const meant = meantVariable(text, writableVariables(context));
      return `지시문 문법이 아닙니다. 대괄호 안에 변수 ID, 바로 뒤에 콜론, 그다음 바꿀 내용을 적으세요. ${meant ? explain(meant) : '바꿀 변수가 없으면 빼세요.'}`;
    }
    case 'unknown-variable': {
      const wanted = plainId(variableId ?? '');
      const meant = writableVariables(context).find(({ id, name }) => wanted !== '' && [id, name].some(word => plainId(word) === wanted));
      return meant ? `없는 변수 ID입니다. ${meant.name}의 ID는 ${meant.id}입니다. ${explain(meant)}`
        : '없는 변수 ID입니다. <현재 상태>에 적힌 ID를 그대로 쓰거나 빼세요.';
    }
    case 'read-only': return '이 변수는 직접 바꿀 수 없습니다. 빼세요.';
    case 'once-true': return '한 번 true가 되면 되돌릴 수 없는 변수입니다. 빼세요.';
    case 'invalid-value': {
      const variable = definition.variables.find(item => item.id === variableId);
      return `이 변수에 쓸 수 없는 값이나 방법입니다. ${variable ? explain(variable) : '고치거나 빼세요.'}`;
    }
  }
}

export function directiveProblems(rejected: readonly RejectedDirective[], context: DirectiveContext): string[] {
  const problems = rejected.map(item => {
    const quoted = item.text.length > MAX_QUOTED ? `${item.text.slice(0, MAX_QUOTED)}…` : item.text;
    return `directives: “${quoted}”은(는) 적용되지 않습니다. ${adviceFor(item, context)}`;
  });
  return problems.length <= MAX_PROBLEMS ? problems
    : [...problems.slice(0, MAX_PROBLEMS), `적용되지 않는 지시문이 ${problems.length - MAX_PROBLEMS}개 더 있습니다. 나머지도 같은 방법으로 확인하세요.`];
}
