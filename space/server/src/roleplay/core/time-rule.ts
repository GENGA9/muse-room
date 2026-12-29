import type { Entry, GameState, Variable, WorldDefinition } from '../vendor/yumina-engine/engine.js';
import { LorebookMatcher, filterEntriesByActiveWorldbooks } from '../vendor/yumina-engine/engine.js';
import { withWorldbookSwitches } from './engine';

const SENTENCE_END = /[.!?。](?:\s|$)|[\r\n]+/u;
const LEADING_MARKS = /^[\s\-•·#>]+/u;
const RANGE = '(\\d{1,2})\\s*(?:[~〜∼\\-–—]|에서)\\s*(\\d{1,2})';
const ABOUT = '(?:(?:매|약|대략|보통)\\s*)?';
const TIME_LABEL = '(?:[^:]{0,20}시간[^:]{0,20}:\\s*|시간대?[은는]\\s*)?';
const PLAYER = '(?:(?:플레이어|주인공|사용자|유저|\\{\\{user\\}\\})[의가]?\\s*)?';
const COUNTED_ACTIONS = [
  `행동[이을은]?\\s*${ABOUT}${RANGE}\\s*(?:회|번|차례)`,
  `${ABOUT}${RANGE}\\s*(?:회|번|차례)의?\\s*행동`,
  `${ABOUT}${RANGE}\\s*턴`,
];
const TRIGGER = '(?:마다|[하되나가오으이]면|(?<=\\s)[뒤후]에?|에\\s한\\s번씩?)(?=[\\s,])';
const ONE_STEP = '(?:(?:한|하나|1)\\s*(?:단계|칸|번)?씩?\\s*|다음(?:\\s*(?:단계|값))?으?로\\s*)?';
const ADVANCES = [
  '(?:진행|이동|전환)(?:한다|된다|합니다|됩니다|하세요|시킨다|시키세요)', '넘어(?:간다|갑니다)', '넘(?:긴다|깁니다|기세요)',
  '바(?:뀐다|뀝니다|꾼다|꿉니다|꾸세요)', '흐(?:른다|릅니다)', '지나(?:간다|갑니다)',
].join('|');
const HAS_EXCEPTION = /않|못|없|금지|말 것|마라|말라|마세요|아니|이상|이하|미만|초과|최소|최대|적어도|제외|예외|전투|교전|쿨다운/u;

const matcher = new LorebookMatcher();

export interface ActionRange {
  from: number;
  to: number;
}

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function timeRulePatterns({ id, name }: Variable): RegExp[] {
  const names = [...new Set([name, id, '시간대'].map(word => word.normalize('NFKC').trim()))].filter(word => word.length > 1)
    .sort((left, right) => right.length - left.length).map(escaped).join('|');
  const period = `(?:(?:한|하나의|1|다음)\\s*)?(?:${names})(?:씩|만큼|으로|[이가을를로은는])?\\s*`;
  return COUNTED_ACTIONS.map(actions => new RegExp(
    `^${TIME_LABEL}${PLAYER}${actions}(.{0,60}?)${TRIGGER}[\\s,]*${period}${ONE_STEP}(?:${ADVANCES})(?:\\s*\\([^)]*\\))?$`, 'u',
  ));
}

function rangesIn(text: string, patterns: readonly RegExp[]): ActionRange[] {
  return text.normalize('NFKC').replace(/\*/gu, '').split(SENTENCE_END).flatMap(part => {
    const sentence = part.replace(LEADING_MARKS, '').trim();
    if (HAS_EXCEPTION.test(sentence)) return [];
    const found = patterns.map(pattern => pattern.exec(sentence)).find(match => match !== null);
    if (!found || new RegExp(TRIGGER, 'u').test(`${found[3]} `)) return [];
    const range = { from: Number(found[1]), to: Number(found[2]) };
    return range.from >= 1 && range.from < range.to ? [range] : [];
  });
}

function entriesAlwaysSent(definition: WorldDefinition, state: GameState, playerText: string): Entry[] {
  const current = withWorldbookSwitches(definition, state, playerText);
  const sent = filterEntriesByActiveWorldbooks(definition.entries.filter(entry => entry.audience !== 'player'), definition.worldbooks, current);
  return matcher.matchWithBudget(sent, [], current, Infinity).alwaysSend
    .filter(entry => entry.role !== 'example' && entry.conditions.length === 0);
}

export function actionsPerPeriod(
  definition: WorldDefinition, variable: Variable, state: GameState, playerText: string,
): ActionRange | null {
  const patterns = timeRulePatterns(variable);
  const texts = [
    variable.behaviorRules || variable.updateHints || '',
    ...entriesAlwaysSent(definition, state, playerText).map(({ content }) => content),
  ];
  const [range, ...others] = texts.flatMap(text => rangesIn(text, patterns));
  return range && others.every(({ from, to }) => from === range.from && to === range.to) ? range : null;
}
