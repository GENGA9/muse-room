import type { Entry } from '../vendor/yumina-engine/engine.js';

const PEOPLE = /NPC|인물|캐릭터|학생|참가자|급우|생존자|\b(?:characters?|students?|participants?|contestants?|survivors?)\b/iu;
const FATAL_CONFLICT = /전투|교전|싸[우운움웠]|죽|사망|살해|\b(?:fight|kill|die|dying|deaths?|combat|battle)/iu;
const PLAYER = '(?:플레이어|주인공|사용자|유저|\\{\\{user\\}\\})';
const ENGLISH_PLAYER = '(?:the )?(?:player|\\{\\{user\\}\\})';
const AWAY_FROM_PLAYER = new RegExp([
  `${PLAYER}[^,;]{0,24}?(?:무관하게|상관\\s?없이|관계\\s?없이|(?:보지|알지) (?:않|못하)는|(?:없는|모르는) (?:곳|데|자리|사이|동안|때))`,
  '화면 밖|보이지 않는 곳',
  `(?:regardless|independent(?:ly)?|irrespective) of ${ENGLISH_PLAYER}|(?:whether or not|no matter what|without) ${ENGLISH_PLAYER}|\\boff-?screen\\b`,
].join('|'), 'giu');
const NEGATED = /않|못|없|금지|말 것|마라|말라|마세요|\b(?:never|not|no|cannot)\b|n't\b/iu;
const SENTENCE_END = /[.!?。]\s|[\r\n]+/u;

export interface DeathCount {
  total: number;
  day: number | null;
  namedFromEarlierDays: number;
}

export function tellsBackgroundDeaths({ content }: Entry): boolean {
  return content.split(SENTENCE_END).some(sentence => {
    const rest = sentence.replace(AWAY_FROM_PLAYER, ' ');
    return rest !== sentence && PEOPLE.test(rest) && FATAL_CONFLICT.test(rest) && !NEGATED.test(rest);
  });
}

function lastRun(counts: readonly DeathCount[], belongs: (count: DeathCount) => boolean): number {
  const length = [...counts].reverse().findIndex(count => !belongs(count));
  return length < 0 ? counts.length : length;
}

function finishedTurnsSinceLast(counts: readonly DeathCount[]): number {
  const latest = counts.at(-1)?.total ?? 0;
  return Math.max(0, lastRun(counts, ({ total }) => total >= latest) - 1);
}

function recordedOnLastDay(counts: readonly DeathCount[]): number {
  const today = counts.at(-1)?.day;
  const from = counts.length - lastRun(counts, ({ day }) => day === today);
  const added = counts.slice(from).reduce((sum, { total, namedFromEarlierDays }, at) => {
    const rise = total - (counts[from + at - 1]?.total ?? 0);
    return sum + rise - Math.min(Math.max(0, rise), namedFromEarlierDays);
  }, 0);
  return Math.max(0, added);
}

export function newDeathFacts(counts: readonly DeathCount[], beforeStory: number) {
  const { total = 0, day = null } = counts.at(-1) ?? {};
  return {
    sinceStart: total,
    finishedTurnsSinceLast: finishedTurnsSinceLast(counts),
    ...(day === null ? {} : { day, today: recordedOnLastDay(counts) }),
    ...(beforeStory > 0 ? { beforeStory } : {}),
  };
}
