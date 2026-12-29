import type { EngineValue } from '../vendor/yumina-engine/engine.js';
import { record } from './data';
import type { RoleplaySession } from './session';
import { scoresByCharacter, survivalLedgerIds, survivalScoreIds, unreadScores, type SurvivalState } from './survival';

const MAX_LOG_ENTRY = 240;
const MAX_ADDED = 160;
const MAX_UNREAD = 5;

type Variables = Record<string, EngineValue>;
export type ScoreVerdict = 'same' | 'differs' | 'cannot-tell';
export type ScoreDoubt = 'no-killer' | 'no-score' | 'scores-before-story' | 'unread-scores' | 'killer-kill-without-score' | 'victim-kill-without-score' | 'earlier-kill-without-killer';

export interface KillScore {
  victim: string;
  killer: string | null;
  victimBefore: number | null;
  killerBefore: number | null;
  byRule: number | null;
  saved: number | null;
  gainedInBroadcast: number | null;
  verdict: ScoreVerdict;
  doubts: ScoreDoubt[];
  logEntry: string | null;
}

export interface TurnScores {
  kills: KillScore[];
  npcScoresAdded: string | null;
  playerScore: { before: EngineValue | null; after: EngineValue | null };
  unreadScores: string[];
}

function addedText(before: EngineValue | undefined, after: EngineValue | undefined): string | null {
  if (typeof after !== 'string' || after === before) return null;
  const isAppended = typeof before === 'string' && after.startsWith(before);
  return (isAppended ? after.slice(before.length) : after).slice(-MAX_ADDED);
}

function logEntryOf(variables: Variables, id: string, survival: SurvivalState): string | null {
  const log = variables[survivalLedgerIds.log];
  const entry = Array.isArray(log) ? log.find(item => record(item) && typeof item['victim'] === 'string' && survival.characterNamed(item['victim'])?.id === id) : undefined;
  return entry === undefined ? null : JSON.stringify(entry).slice(0, MAX_LOG_ENTRY);
}

export function turnScores(session: RoleplaySession, survival: SurvivalState | undefined, at: number): TurnScores | null {
  const turn = session.turns[at];
  const before = session.turns[at - 1]?.checkpoint.variables;
  const broadcasts = turn && survival?.broadcastsOf(turn.id);
  if (!turn || !before || !survival || !broadcasts?.length) return null;
  const after = turn.checkpoint.variables;
  const { npc, player } = survivalScoreIds;
  const scores = scoresByCharacter(before[npc], survival.characterNamed);
  const playerScore = before[player];
  if (typeof playerScore === 'number') scores.set(survival.playerId, playerScore);
  const unread = unreadScores(before[npc], survival.characterNamed);
  const earlier = session.turns.slice(1, at).flatMap(({ id }) => survival.broadcastsOf(id));
  const hasKilled = (id: string) => earlier.some(({ killer }) => killer?.id === id);

  const kills = broadcasts.map(({ victim, killer, gained, score }): KillScore => {
    const victimBefore = scores.get(victim.id) ?? null;
    const killerBefore = killer && (scores.get(killer.id) ?? null);
    const byRule = killer && (killerBefore ?? 0) + 1 + (victimBefore ?? 0);
    const isMissing = victimBefore === null || (killer !== null && killerBefore === null);
    const doubts: ScoreDoubt[] = [
      ...(killer === null ? ['no-killer' as const] : []),
      ...(score === null ? ['no-score' as const] : []),
      ...(isMissing && survival.deathsBeforeStory > 0 ? ['scores-before-story' as const] : []),
      ...(isMissing && unread.length ? ['unread-scores' as const] : []),
      ...(killer && killerBefore === null && hasKilled(killer.id) ? ['killer-kill-without-score' as const] : []),
      ...(victimBefore === null && hasKilled(victim.id) ? ['victim-kill-without-score' as const] : []),
      ...(isMissing && earlier.some(kill => kill.killer === null) ? ['earlier-kill-without-killer' as const] : []),
    ];
    const isSame = score === byRule && (gained === null || gained === 1 + (victimBefore ?? 0));
    const verdict = doubts.length || byRule === null ? 'cannot-tell' : isSame ? 'same' : 'differs';
    if (killer && byRule !== null) scores.set(killer.id, score ?? byRule);
    scores.delete(victim.id);
    return {
      victim: victim.name, killer: killer?.name ?? null, victimBefore, killerBefore, byRule, saved: score, gainedInBroadcast: gained,
      verdict, doubts, logEntry: logEntryOf(after, victim.id, survival),
    };
  });
  return {
    kills, npcScoresAdded: addedText(before[npc], after[npc]),
    playerScore: { before: before[player] ?? null, after: after[player] ?? null }, unreadScores: unread.slice(0, MAX_UNREAD),
  };
}
