import { MAX_TEXT } from './data';
import { DEFAULT_PROMPT_MAX_CHARS, wholePromptSize } from './prompt';
import type { PromptSize } from './prompt';
import { lastTurn, timestamp } from './session';
import type { PendingTurn, RoleplaySession } from './session';

const SUBMIT_RESERVE = 8_000;
const FOLD_AT = DEFAULT_PROMPT_MAX_CHARS - SUBMIT_RESERVE;
const MAX_FOLDED_CHARS = 16_000;
const MIN_FOLDED_CHARS = 4_000;
const MIN_FOLDED_SCENES = 8;
const EXCERPT_COST = 200;

function foldBudget({ chars, scenes }: PromptSize): number {
  const total = scenes.reduce((sum, scene) => sum + scene.chars, 0);
  const recent = scenes.reduce((sum, scene) => sum + (scene.isRecent ? scene.chars : 0), 0);
  const waiting = scenes.filter(scene => !scene.isRecent).length * EXCERPT_COST;
  return Math.max(MIN_FOLDED_CHARS, Math.min(MAX_FOLDED_CHARS, FOLD_AT - (chars - total) - recent - waiting));
}

function summaryThrough(session: RoleplaySession): number | null {
  const size = wholePromptSize(session);
  if (size.chars <= FOLD_AT && !size.isTrimmed) return null;
  const budget = foldBudget(size);
  let through: number | null = null;
  let folded = 0;
  for (const [index, scene] of size.scenes.entries()) {
    folded += scene.chars;
    if (scene.isRecent || (index >= MIN_FOLDED_SCENES && folded > budget)) break;
    through = scene.id;
  }
  return through;
}

function markPending(session: RoleplaySession, turn: Omit<PendingTurn, 'summaryThrough'>, now: number): RoleplaySession {
  const waiting: RoleplaySession = {
    ...session, updatedAt: timestamp(now), revision: session.revision + 1, problem: null,
    pending: { text: turn.text, clientMessageId: turn.clientMessageId, summaryThrough: null },
  };
  return { ...waiting, pending: { ...waiting.pending!, summaryThrough: summaryThrough(waiting) } };
}

export function beginTurn(session: RoleplaySession, input: { text: string; clientMessageId: string; now: number }): RoleplaySession {
  if (session.seen.includes(input.clientMessageId)) return session;
  if (session.pending) throw new Error('이전 행동에 대한 답을 기다리고 있습니다.');
  const text = input.text.trim();
  if (!text || text.length > MAX_TEXT || !input.clientMessageId.trim() || input.clientMessageId.length > 160) {
    throw new Error('플레이어의 행동이나 메시지 ID가 올바르지 않습니다.');
  }
  return markPending({ ...session, seen: [...session.seen, input.clientMessageId] }, { text, clientMessageId: input.clientMessageId }, input.now);
}

export function retryTurn(session: RoleplaySession, now: number): RoleplaySession {
  if (session.pending) return markPending(session, session.pending, now);
  const { playerText, clientMessageId } = lastTurn(session);
  if (playerText === null || clientMessageId === null) throw new Error('다시 쓸 턴이 없습니다.');
  return markPending({ ...session, turns: session.turns.slice(0, -1) }, { text: playerText, clientMessageId }, now);
}
