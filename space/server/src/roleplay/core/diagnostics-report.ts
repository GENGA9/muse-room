import type { StatChange } from '../contract';
import {
  branchOf, comparedWithLatestCard, guidesDueAfter, isSameMoment, nextPromptReports, ruleFacts, savedTurnFacts, timeRuleFacts,
  type CardSources, type RecordBranch, type RuleFacts, type SavedTurnFacts, type StoryMoment,
} from './diagnostics';
import type { AnswerFacts, DiagnosticRecord, SentFacts } from './diagnostics-records';
import type { PromptOptions, PromptReport } from './prompt';
import { turnScores, type ScoreVerdict } from './kill-scores';
import type { RoleplaySession, SavedTurn } from './session';
import { survivalState } from './survival';

export const NO_RECORD = '기록 없음';
export const NOT_ON_CARD = '카드에 없음';

const KILL_POINTS_NOTE = '킬 1회 1점에 피해자의 점수를 더한 값과 저장된 KP를 견준 턴. 턴 상세의 killPoints에 전후 값이 있음. 고치지는 않음';
const EXCERPT = 240;
const LIST_LIMITS = [60, 30, 15, 8, 4, 2];
const CLIP_LIMITS = [
  { text: 1_200, items: 40 }, { text: 400, items: 24 }, { text: 160, items: 12 }, { text: 80, items: 6 }, { text: 40, items: 3 },
];

export type TurnOutcome =
  | 'moved' | 'not-delivered' | 'cut-from-prompt' | 'no-answer' | 'directives-refused' | 'guide-not-followed' | 'no-rule-fired' | 'no-record';

const OUTCOME_MEANINGS: Record<TurnOutcome, string> = {
  moved: '이 값이 바뀜',
  'not-delivered': '지시문이 뮤즈에게 전달되지 않음',
  'cut-from-prompt': '길이 때문에 카드 설정이나 규칙 안내가 빠진 지시문을 보냈고 값이 그대로임',
  'no-answer': '지시문은 전달됐지만 저장된 답이 없음',
  'directives-refused': '뮤즈가 낸 지시문이 거부됐고 값이 그대로임',
  'guide-not-followed': '앞 턴에 발동한 규칙의 안내가 지시문에 들어갔는데 값이 그대로임. 조우처럼 값에 남지 않는 일은 그 턴의 scene을 읽어 확인',
  'no-rule-fired': '앞 턴에 안내를 남긴 규칙이 없고 값도 그대로임',
  'no-record': '값이 그대로이고, 전달·축소·거부는 기록이 없어 가릴 수 없음',
};

const VALUES = { timeAndDay: ['time', 'day'], survivorsAndDeaths: ['survivors', 'deaths'] } as const satisfies Record<string, readonly (keyof StoryMoment)[]>;
type ValueGroup = keyof typeof VALUES;
const VALUE_GROUPS = Object.keys(VALUES) as ValueGroup[];

export interface RecordedTurn {
  revision: number;
  branch: RecordBranch | 'unknown';
  turn: number | null;
  sentAt: number | null;
  sent: SentFacts | null;
  answers: (AnswerFacts & { at: number })[];
  afterTimeQuestion?: AfterTimeQuestion;
}

export type AfterTimeQuestion = 'time-moved' | 'time-same' | 'no-saved-answer';

export interface StoryDiagnosis {
  session: RoleplaySession;
  facts: SavedTurnFacts[];
  recorded: RecordedTurn[] | null;
  survival: ReturnType<typeof survivalState>;
  sources: CardSources;
}

function afterTimeQuestion(answers: readonly AnswerFacts[], saved: readonly (StoryMoment | undefined)[]): Pick<RecordedTurn, 'afterTimeQuestion'> {
  if (!answers.some(({ timeQuestion }) => timeQuestion)) return {};
  const applied = answers.find(({ status }) => status === 'applied');
  const [before, after] = saved.every(Boolean) ? saved : [applied?.before, applied?.after];
  if (!before || !after) return { afterTimeQuestion: 'no-saved-answer' };
  return { afterTimeQuestion: VALUES.timeAndDay.every(key => before[key] === after[key]) ? 'time-same' : 'time-moved' };
}

function recordedTurns(session: RoleplaySession, records: readonly DiagnosticRecord[], facts: readonly SavedTurnFacts[]): RecordedTurn[] {
  const byRevision = new Map<number, DiagnosticRecord[]>();
  for (const record of records) byRevision.set(record.revision, [...(byRevision.get(record.revision) ?? []), record]);
  return [...byRevision].sort(([left], [right]) => left - right).map(([revision, group]): RecordedTurn => {
    const sentRecord = group.find(({ sent }) => sent);
    const sent = sentRecord?.sent ?? null;
    const sentAt = sentRecord?.at ?? null;
    const answers = group.flatMap(({ answer, at }) => (answer
      ? [{ ...answer, at, elapsedMs: answer.elapsedMs ?? (sentAt === null ? null : Math.max(0, at - sentAt)) }] : []));
    const place = sent ?? answers.find(({ messageId }) => messageId !== undefined);
    const saved = session.turns.findIndex(turn => turn.revision === revision);
    const branch = saved >= 0 ? 'current' : place?.baseTurnId === undefined || place.messageId === undefined ? 'unknown'
      : branchOf(session, { revision, baseTurnId: place.baseTurnId, messageId: place.messageId });
    return { revision, branch, turn: place?.turn ?? (saved >= 0 ? saved : null), sentAt, sent, answers, ...afterTimeQuestion(answers, [facts[saved - 1], facts[saved]]) };
  });
}

export function diagnoseStory(session: RoleplaySession, records: readonly DiagnosticRecord[] | null, sources: CardSources = {}): StoryDiagnosis {
  const facts = savedTurnFacts(session, sources);
  return { session, facts, recorded: records && recordedTurns(session, records, facts), survival: survivalState(session), sources };
}

function turnRanges(turns: Iterable<number>): string {
  const sorted = [...new Set(turns)].sort((left, right) => left - right);
  const ranges: [number, number][] = [];
  for (const turn of sorted) {
    const last = ranges.at(-1);
    if (last && last[1] === turn - 1) last[1] = turn;
    else ranges.push([turn, turn]);
  }
  return ranges.map(([from, to]) => (from === to ? String(from) : `${from}~${to}`)).join(', ');
}

function counted(turns: readonly number[]): { count: number; turns: string } {
  return { count: new Set(turns).size, turns: turnRanges(turns) };
}

function shownMoment({ time, day, survivors, deaths }: StoryMoment): Record<string, unknown> {
  return { time: time ?? NOT_ON_CARD, day: day ?? NOT_ON_CARD, survivors: survivors ?? NOT_ON_CARD, deaths: deaths ?? NOT_ON_CARD };
}

function lostParts(sent: SentFacts): string[] {
  return [
    ...(sent.omitted ?? []),
    ...(sent.storyRules ?? []).filter(rule => !rule.isIncluded).map(({ name }) => name),
    ...(sent.guides ?? []).filter(guide => !guide.isIncluded).map(({ rules, text }) => `안내(${rules.join(', ') || text.slice(0, 40)})`),
  ].filter((name, at, all) => all.indexOf(name) === at);
}

function hasSameValues(facts: readonly SavedTurnFacts[], turn: number, group: ValueGroup): boolean {
  return VALUES[group].every(key => facts[turn - 1]?.[key] === facts[turn]?.[key]);
}

function groupsOnCard(facts: readonly SavedTurnFacts[]): ValueGroup[] {
  return VALUE_GROUPS.filter(group => facts.some(moment => VALUES[group].some(key => moment[key] !== null)));
}

function savedTurnOutcomes(diagnosis: StoryDiagnosis, turn: number, recorded: RecordedTurn | undefined): Partial<Record<ValueGroup | 'story', TurnOutcome>> {
  const { facts } = diagnosis;
  const reason = reasonForStanding(diagnosis, turn, recorded);
  const groups = groupsOnCard(facts);
  if (!groups.length) return { story: reason };
  return Object.fromEntries(groups.map(group => [group, hasSameValues(facts, turn, group) ? reason : 'moved']));
}

function reasonForStanding({ facts, session }: StoryDiagnosis, turn: number, recorded: RecordedTurn | undefined): TurnOutcome {
  if (!recorded?.sent) return recorded?.answers.some(({ rejected }) => rejected.length) ? 'directives-refused' : 'no-record';
  if (lostParts(recorded.sent).length) return 'cut-from-prompt';
  if (recorded.answers.some(({ rejected }) => rejected.length)) return 'directives-refused';
  return guidesDueAfter(session, turn - 1, facts).some(({ kind }) => kind === 'context') ? 'guide-not-followed' : 'no-rule-fired';
}

function outcomeOfUnsaved({ sent, answers }: RecordedTurn): TurnOutcome {
  if (sent && !sent.isDelivered) return 'not-delivered';
  if (answers.some(({ rejected }) => rejected.length)) return 'directives-refused';
  return 'no-answer';
}

const recordOfSavedTurn = ({ recorded, session }: StoryDiagnosis, turn: number): RecordedTurn | undefined => {
  const revision = session.turns[turn]?.revision;
  return revision === undefined ? undefined : recorded?.find(item => item.revision === revision);
};

function timeline(facts: readonly SavedTurnFacts[]) {
  const spans: { from: number; to: number; moment: SavedTurnFacts }[] = [];
  for (const moment of facts) {
    const last = spans.at(-1);
    if (last && isSameMoment(last.moment, moment)) last.to = moment.turn;
    else spans.push({ from: moment.turn, to: moment.turn, moment });
  }
  return spans.map(({ from, to, moment }) => ({ turns: from === to ? String(from) : `${from}~${to}`, ...shownMoment(moment) }));
}

function lastChangeTurn(facts: readonly SavedTurnFacts[], key: keyof StoryMoment): number {
  const now = facts.at(-1)?.[key];
  const turnsBack = [...facts].reverse().findIndex(moment => moment[key] !== now);
  return turnsBack < 0 ? 0 : facts.length - turnsBack;
}

function shownRule(rule: RuleFacts, limit: number) {
  const { firedTurns, fired, chance, cooldownTurns, maxFireCount, freeFromTurn, ...rest } = rule;
  return {
    ...rest, fired: fired ?? NO_RECORD,
    ...(firedTurns.length ? { lastFiredTurn: firedTurns.at(-1), firedTurns: turnRanges(firedTurns.slice(-limit)) } : {}),
    ...(chance === null ? {} : { chancePercent: chance }), ...(cooldownTurns === null ? {} : { cooldownTurns }),
    ...(maxFireCount === null ? {} : { maxFireCount }), ...(freeFromTurn === null ? {} : { freeFromTurn }),
  };
}

function kept<Item>(items: readonly Item[], limit: number): { items: Item[]; leftOut?: number } {
  return items.length <= limit ? { items: [...items] } : { items: items.slice(-limit), leftOut: items.length - limit };
}

function shownPrompt({ maxChars, chars, omitted, storyRules, guides, scenes, hasTimeCheck, hasDeathCheck, hasCutValues }: PromptReport) {
  return {
    maxChars, chars, omitted: omitted.map(({ name }) => name),
    timeAndDeathRules: storyRules.map(({ name, tells, isIncluded }) => ({ name, tells, inPrompt: isIncluded })),
    guides: guides.map(({ kind, text, isIncluded }) => ({ kind, text: excerpt(text, 80), inPrompt: isIncluded })),
    scenes, hasTimeCheck, hasDeathCheck, hasCutValues,
  };
}

function excerpt(text: string, limit = EXCERPT): string {
  return text.length <= limit ? text : `${text.slice(0, limit)}…`;
}

function attempt<Value>(work: () => Value): Value | string {
  try {
    return work();
  } catch (error) {
    return `계산하지 못함: ${error instanceof Error ? error.message : String(error)}`;
  }
}

export interface SummaryOptions {
  prompt: PromptOptions;
  promptLimits: readonly number[];
  recordsNote: string | null;
  prompts: readonly { revision: number; chars: number; parts: number }[];
}

export function sizeOf(value: unknown): number {
  return JSON.stringify(JSON.stringify(value)).length;
}

export function storySummary(diagnosis: StoryDiagnosis, options: SummaryOptions, maxSize: number): unknown {
  const { session, facts, recorded, sources } = diagnosis;
  const last = facts.at(-1)!;
  const rules = ruleFacts(session, facts, sources);
  const turns = facts.slice(1).map(({ turn }) => turn);
  const outcomes = new Map<string, Map<TurnOutcome, number[]>>();
  for (const turn of turns) {
    for (const [group, outcome] of Object.entries(savedTurnOutcomes(diagnosis, turn, recordOfSavedTurn(diagnosis, turn)))) {
      const ofGroup = outcomes.get(group) ?? new Map<TurnOutcome, number[]>();
      outcomes.set(group, ofGroup.set(outcome, [...(ofGroup.get(outcome) ?? []), turn]));
    }
  }
  const seenOutcomes = new Set([...outcomes.values()].flatMap(ofGroup => [...ofGroup.keys()]));
  const placed = (recorded ?? []).filter(item => item.turn !== null && item.branch !== 'discarded');
  const turnsWhere = (matches: (item: RecordedTurn) => boolean) => counted(placed.filter(matches).map(({ turn }) => turn!));
  const answered = (matches: (answer: AnswerFacts) => boolean) => turnsWhere(({ answers }) => answers.some(matches));
  const comparison = attempt(() => comparedWithLatestCard(session, sources));
  const next = attempt(() => nextPromptReports(session, options.prompt, options.promptLimits).map(shownPrompt));
  const spans = timeline(facts);
  const timeRule = attempt(() => timeRuleFacts(session, sources) ?? NOT_ON_CARD);
  const askedTime = (after: AfterTimeQuestion) => turnsWhere(item => item.afterTimeQuestion === after);
  const guided = turns.filter(turn => guidesDueAfter(session, turn - 1, facts).some(({ kind }) => kind === 'context'));
  const killScores = turns.flatMap(turn => (turnScores(session, diagnosis.survival, turn)?.kills ?? []).map(({ verdict }) => ({ turn, verdict })));
  const killsWith = (wanted: ScoreVerdict) => counted(killScores.filter(({ verdict }) => verdict === wanted).map(({ turn }) => turn));
  const recordedNow = turns.filter(turn => recordOfSavedTurn(diagnosis, turn)?.sent);
  const build = (limit: number) => ({
    story: {
      id: session.id, name: session.world.definition.name, turns: last.turn, revision: session.revision,
      state: session.problem !== null ? 'failed' : session.pending ? 'waiting' : 'idle', problem: session.problem,
    },
    now: {
      ...shownMoment(last), timeSameSinceTurn: lastChangeTurn(facts, 'time'), survivorsSameSinceTurn: lastChangeTurn(facts, 'survivors'), timeRule,
    },
    timeline: kept(spans, limit),
    ...(killScores.length ? {
      killPoints: { note: KILL_POINTS_NOTE, sameAsRule: killsWith('same'), differsFromRule: killsWith('differs'), cannotTell: killsWith('cannot-tell') },
    } : {}),
    outcomes: Object.fromEntries([...outcomes].map(([group, ofGroup]) => [
      group, Object.fromEntries([...ofGroup].map(([outcome, at]) => [outcome, counted(at)])),
    ])),
    outcomeMeanings: Object.fromEntries([...seenOutcomes].map(outcome => [outcome, OUTCOME_MEANINGS[outcome]])),
    rules: {
      inStory: rules.length,
      ...(comparison === null || typeof comparison === 'string' ? { latestCard: comparison ?? '같은 카드를 찾지 못함' } : comparison),
      neverFired: rules.filter(rule => rule.fired === 0 && rule.blockedNow !== 'off').map(({ id }) => id),
      ...kept(rules.map(rule => shownRule(rule, limit)), limit),
    },
    guides: {
      note: '앞 턴에 발동한 규칙이 안내를 남긴 턴. 저장본에서 센 값이라 업데이트 전 턴도 들어감',
      due: counted(guided),
      sameValuesAfter: Object.fromEntries(groupsOnCard(facts).map(group => [group, counted(guided.filter(turn => hasSameValues(facts, turn, group)))])),
    },
    records: recorded === null ? options.recordsNote ?? NO_RECORD : {
      ...(options.recordsNote ? { note: options.recordsNote } : {}),
      turnsWithRecord: counted(recordedNow), turnsWithoutRecord: counted(turns.filter(turn => !recordedNow.includes(turn))),
      sendFailed: turnsWhere(({ sent }) => sent !== null && !sent.isDelivered),
      shortened: turnsWhere(({ sent }) => (sent?.shortened ?? 0) > 0),
      settingsCut: turnsWhere(({ sent }) => sent !== null && lostParts(sent).length > 0),
      settingsCutNames: [...new Set(placed.flatMap(({ sent }) => (sent ? lostParts(sent) : [])))].slice(0, limit),
      directivesRefused: answered(({ rejected }) => rejected.length > 0),
      askedAgain: answered(({ status }) => status === 'invalid'),
      askedAboutTime: {
        ...answered(({ timeQuestion }) => timeQuestion !== undefined),
        timeMovedAfter: askedTime('time-moved'), timeSameAfter: askedTime('time-same'), noSavedAnswer: askedTime('no-saved-answer'),
      },
      askedAboutCount: answered(({ countQuestion }) => countQuestion !== undefined),
      lateAnswers: answered(({ status }) => status === 'stale'),
      discardedBranch: (recorded ?? []).filter(({ branch }) => branch === 'discarded').length,
      prompts: options.prompts.slice(-limit),
    },
    ifSentNow: { note: '보내지 않고 지금 저장된 이야기로 지어 본 다음 지시문. 행동은 마지막 행동과 같은 글로 가정', prompts: next },
  });
  return fitted(LIST_LIMITS.map(limit => () => build(limit)), maxSize);
}

function fitted(builds: readonly (() => unknown)[], maxSize: number): unknown {
  for (const build of builds) {
    const value = build();
    if (sizeOf(value) <= maxSize) return value;
  }
  const smallest = builds.at(-1)?.();
  for (const limits of CLIP_LIMITS) {
    const value = clipped(smallest, limits);
    if (sizeOf(value) <= maxSize) return value;
  }
  return { clipped: true, problem: '한 번에 보여 줄 크기를 넘었습니다. 턴 범위를 좁혀 다시 부르세요.' };
}

function clipped(value: unknown, limits: { text: number; items: number }): unknown {
  if (typeof value === 'string') return excerpt(value, limits.text);
  if (Array.isArray(value)) {
    const items = value.slice(0, limits.items).map(item => clipped(item, limits));
    return value.length > limits.items ? [...items, `…${value.length - limits.items}개 더`] : items;
  }
  if (typeof value !== 'object' || value === null) return value;
  const entries = Object.entries(value);
  return Object.fromEntries([
    ...entries.slice(0, limits.items).map(([key, item]) => [key, clipped(item, limits)]),
    ...(entries.length > limits.items ? [['…', `${entries.length - limits.items}개 더`]] : []),
  ]);
}

function shownChange({ id, from, to }: StatChange): string {
  return `${id}: ${excerpt(from, 60)} → ${excerpt(to, 60)}`;
}

function shownScene(turn: SavedTurn) {
  const speakers = [...new Set(turn.segments.flatMap(({ kind, speaker }) => (kind === 'speech' && speaker ? [speaker] : [])))];
  return { speakers, text: excerpt(turn.segments.map(({ display }) => display).join(' '), EXCERPT * 2) };
}

const shownTime = (at: number | null) => (at === null ? NO_RECORD : new Date(at).toISOString());

function shownAnswer({ at, elapsedMs, before, after, problems, directives, rejected, wrote, standing, ...rest }: RecordedTurn['answers'][number]) {
  return {
    at: shownTime(at), seconds: elapsedMs === null ? NO_RECORD : Math.round(elapsedMs / 100) / 10, ...rest,
    directives: directives.lines, ...(directives.leftOut ? { directivesLeftOut: directives.leftOut } : {}), wrote, rejected,
    problems: problems.lines, ...(problems.leftOut ? { problemsLeftOut: problems.leftOut } : {}),
    ...(before && after ? { before: shownMoment(before), after: shownMoment(after) } : {}),
    ...(standing ? { standing } : {}),
  };
}

function shownRecord({ revision, branch, sentAt, sent, answers, afterTimeQuestion: after }: RecordedTurn) {
  const { messageId: _messageId, baseTurnId: _baseTurnId, turn: _turn, ...facts } = sent ?? {};
  return {
    revision, branch, ...(after ? { afterTimeQuestion: after } : {}), sent: sent ? { at: shownTime(sentAt), ...facts } : NO_RECORD,
    answers: answers.length ? answers.map(({ messageId: _id, baseTurnId: _base, turn: _at, ...answer }) => shownAnswer(answer)) : NO_RECORD,
  };
}

function savedTurn(diagnosis: StoryDiagnosis, at: number) {
  const { session, facts } = diagnosis;
  const turn = session.turns[at]!;
  const now = facts[at]!;
  const before = facts[at - 1];
  const own = recordOfSavedTurn(diagnosis, at);
  const killPoints = turnScores(session, diagnosis.survival, at);
  const included = (text: string) => own?.sent?.guides?.find(guide => text.startsWith(guide.text.slice(0, EXCERPT)))?.isIncluded ?? NO_RECORD;
  return {
    turn: at, turnId: turn.id, at: shownTime(turn.createdAt),
    ...(before ? { outcome: savedTurnOutcomes(diagnosis, at, own), before: shownMoment(before) } : {}), after: shownMoment(now),
    guides: guidesDueAfter(session, at - 1, facts).map(({ kind, rules, text }) => ({ kind, rules, text: excerpt(text, 120), inPrompt: included(text) })),
    action: turn.playerText === null ? null : excerpt(turn.playerText), scene: shownScene(turn), changes: turn.changes.map(shownChange),
    ...(killPoints ? { killPoints } : {}),
    firedRules: now.fired ?? NO_RECORD, standing: now.standing ?? NO_RECORD,
    record: own ? shownRecord(own) : NO_RECORD,
  };
}

export function turnPage(diagnosis: StoryDiagnosis, range: { from: number; to: number }, maxSize: number): unknown {
  const { facts, recorded } = diagnosis;
  const last = facts.length - 1;
  const lastRecorded = Math.max(last, ...(recorded ?? []).map(({ turn }) => turn ?? 0));
  const from = Math.min(range.from, lastRecorded);
  const to = Math.min(Math.max(from, range.to), lastRecorded);
  const others = (at: number) => (recorded ?? [])
    .filter(item => item.branch !== 'current' && item.turn === at)
    .map(item => ({ outcome: outcomeOfUnsaved(item), ...shownRecord(item) }));
  const shownTurn = (at: number) => {
    const notInStory = others(at);
    return {
      ...(at <= last ? savedTurn(diagnosis, at) : { turn: at, saved: false }), ...(notInStory.length ? { notInStory } : {}),
    };
  };
  const page = (turns: readonly unknown[], through: number) => ({
    turns, storyTurns: last, outcomeMeanings: OUTCOME_MEANINGS, ...(through < to ? { next: { fromTurn: through + 1, toTurn: to } } : {}),
  });
  const turns: unknown[] = [];
  for (let at = from; at <= to; at += 1) {
    const turn = shownTurn(at);
    if (sizeOf(page([...turns, turn], at)) > maxSize) {
      if (turns.length) return page(turns, at - 1);
      return fitted(CLIP_LIMITS.map(limits => () => ({ ...page([clipped(turn, limits)], at), clipped: true })), maxSize);
    }
    turns.push(turn);
  }
  return page(turns, to);
}
