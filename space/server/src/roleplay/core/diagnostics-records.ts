import { directiveTargets, isSameMoment, rulesWriting, savedTurnFacts, type CardSources, type RuleStanding, type StoryMoment } from './diagnostics';
import type { RejectedDirective } from './engine';
import type { ActorPrompt, PromptReport } from './prompt';
import { lastTurn } from './session';
import type { ApplyResult, RoleplaySession } from './session';
import type { CountQuestion } from './auto-values';
import type { TimeQuestion } from './time-question';

const MAX_DIRECTIVE_CHARS = 8_000;
const MAX_PROBLEM_CHARS = 6_000;
const MAX_LINE = 2_000;
const MAX_ERROR = 400;
const MAX_GUIDE_TEXT = 200;
const MAX_NAME = 60;
const MAX_REJECTED = 40;
const SECRET_AFTER_NAME = /((?:authorization|api[_-]?key|access[_-]?key|token|secret|password|passwd|cookie)["']?\s*[:=]\s*["']?|\b(?:bearer|basic)\s+)(?:(?:bearer|basic)\s+)?[^\s"',;&]{8,}/giu;
const SECRET_SHAPE = /\b(?:sk|pk|ghp|gho|xox[abp])[-_][\w-]{8,}|\beyJ[\w-]+\.[\w-]+(?:\.[\w-]+)?|\b(?=[\w+/-]*\d)(?=[\w+/-]*[A-Za-z])[\w+/-]{32,}={0,2}/gu;

export interface KeptLines {
  lines: string[];
  leftOut: number;
}

export interface PromptAttempt {
  maxChars: number;
  written: ActorPrompt;
  problem: string | null;
}

export interface SentGuide {
  kind: 'context' | 'directive';
  rules: string[];
  text: string;
  isIncluded: boolean;
}

export interface SentFacts extends Partial<Omit<PromptReport, 'omitted' | 'guides' | 'chars' | 'maxChars'>> {
  turn: number;
  baseTurnId: number;
  messageId: string;
  isDelivered: boolean;
  problem: string | null;
  chars: number | null;
  maxChars: number | null;
  shortened: number;
  attempts: { maxChars: number; chars: number; problem: string | null }[];
  omitted?: string[];
  guides?: SentGuide[];
}

export type AnswerStatus = 'applied' | 'invalid' | 'stale' | 'missing';
export type StaleReason = 'not-waiting' | 'other-revision' | 'already-failed' | 'changed-while-saving';

export interface AnswerFacts {
  status: AnswerStatus;
  staleReason?: StaleReason;
  turn?: number;
  baseTurnId?: number;
  messageId?: string;
  elapsedMs: number | null;
  problems: KeptLines;
  directives: KeptLines;
  rejected: { text: string; reason: RejectedDirective['reason'] }[];
  isDirectivesChecked: boolean;
  isDeathsChecked: boolean;
  isDeadSpeechNarrated: boolean;
  timeQuestion?: TimeQuestion;
  countQuestion?: CountQuestion;
  wrote: string[];
  fired?: string[];
  standing?: RuleStanding | null;
  before?: StoryMoment;
  after?: StoryMoment;
}

export interface SubmittedAnswer {
  directives?: readonly string[] | null | undefined;
  directivesChecked?: boolean | undefined;
  deathsChecked?: boolean | undefined;
  narrateDeadSpeakers?: boolean | undefined;
}

export interface JudgedAnswer {
  session: RoleplaySession | null;
  status: AnswerStatus;
  staleReason?: StaleReason;
  problems: readonly string[];
  result?: ApplyResult;
}

export function withoutSecrets(text: string): string {
  return text.replace(SECRET_AFTER_NAME, '$1[가림]').replace(SECRET_SHAPE, '[가림]');
}

function shownError(problem: string | null): string | null {
  return problem === null ? null : withoutSecrets(problem).slice(0, MAX_ERROR);
}

function keptLines(lines: readonly string[], maxChars: number): KeptLines {
  const kept: string[] = [];
  let left = maxChars;
  for (const line of lines) {
    if (left <= 0) break;
    const text = line.length > Math.min(MAX_LINE, left) ? `${line.slice(0, Math.min(MAX_LINE, left))}…` : line;
    kept.push(text);
    left -= Math.max(1, text.length);
  }
  return { lines: kept, leftOut: lines.length - kept.length };
}

function reportFacts(session: RoleplaySession, written: ActorPrompt): Partial<SentFacts> {
  const { omitted, guides, chars: _chars, maxChars: _maxChars, storyRules, ...rest } = written.report();
  return {
    ...rest,
    storyRules: storyRules.map(rule => ({ ...rule, name: rule.name.slice(0, MAX_NAME) })),
    omitted: omitted.map(({ name }) => name.slice(0, MAX_NAME)),
    guides: guides.map(({ kind, text, isIncluded }) => ({
      kind, rules: rulesWriting(session.world.definition, text), text: text.slice(0, MAX_GUIDE_TEXT), isIncluded,
    })),
  };
}

export function sentFacts(pending: RoleplaySession, attempts: readonly PromptAttempt[], problem: string | null): SentFacts {
  const last = attempts.at(-1);
  return {
    turn: pending.turns.length, baseTurnId: lastTurn(pending).id, messageId: pending.pending?.clientMessageId ?? '',
    isDelivered: problem === null, problem: shownError(problem),
    chars: last?.written.prompt.length ?? null, maxChars: last?.maxChars ?? null, shortened: Math.max(0, attempts.length - 1),
    attempts: attempts.map(({ maxChars, written, problem: refused }) => ({ maxChars, chars: written.prompt.length, problem: shownError(refused) })),
    ...(last ? reportFacts(pending, last.written) : {}),
  };
}

function momentOf({ time, day, survivors, deaths }: StoryMoment): StoryMoment {
  return { time, day, survivors, deaths };
}

function appliedFacts(session: RoleplaySession, result: ApplyResult, sources: CardSources): Partial<AnswerFacts> {
  const facts = savedTurnFacts(result.session, sources);
  const after = facts.at(-1);
  const before = facts[session.turns.length - 1];
  return after && before
    ? { fired: [...result.firedRules], standing: after.standing, before: momentOf(before), after: momentOf(after) } : {};
}

export function answerFacts(judged: JudgedAnswer, submitted: SubmittedAnswer, now: number, sources: CardSources = {}): AnswerFacts {
  const { session, status, staleReason, problems, result } = judged;
  const directives = submitted.directives ?? [];
  const isForPending = session?.pending && staleReason !== 'other-revision' && staleReason !== 'already-failed';
  const kept = keptLines(directives, MAX_DIRECTIVE_CHARS);
  return {
    status, ...(staleReason ? { staleReason } : {}),
    ...(isForPending ? { turn: session.turns.length, baseTurnId: lastTurn(session).id, messageId: session.pending!.clientMessageId } : {}),
    elapsedMs: isForPending ? Math.max(0, now - session.updatedAt) : null,
    problems: keptLines(problems, MAX_PROBLEM_CHARS), directives: kept,
    rejected: (result?.rejected ?? []).slice(0, MAX_REJECTED).map(({ text, reason }) => ({ text: text.slice(0, MAX_GUIDE_TEXT), reason })),
    isDirectivesChecked: submitted.directivesChecked === true, isDeathsChecked: submitted.deathsChecked === true,
    isDeadSpeechNarrated: submitted.narrateDeadSpeakers === true,
    ...(result?.timeQuestion ? { timeQuestion: result.timeQuestion } : {}),
    ...(result?.countQuestion ? { countQuestion: result.countQuestion } : {}),
    wrote: directiveTargets(kept.lines),
    ...(session && result && status === 'applied' ? appliedFacts(session, result, sources) : {}),
  };
}

export interface DiagnosticRecord {
  revision: number;
  at: number;
  sent?: SentFacts;
  answer?: AnswerFacts;
}

export function hasMoved({ before, after }: AnswerFacts): boolean {
  return Boolean(before && after && !isSameMoment(before, after));
}
