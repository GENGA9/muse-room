import { record } from './data';
import type { Checkpoint, SavedTurn } from './session';

const COMPARED_LEVELS = 4;

type Change =
  | { set: unknown }
  | { splice: [dropped: number, start: number, removed: number, added: unknown[]] }
  | { keys: Record<string, Change>; gone?: string[] };

function same(before: unknown, after: unknown): boolean {
  return before === after || JSON.stringify(before) === JSON.stringify(after);
}

function listChange(whole: unknown[], after: unknown[]): Change {
  const dropped = Math.max(0, whole.findIndex(item => same(item, after[0])));
  const before = whole.slice(dropped);
  const shorter = Math.min(before.length, after.length);
  let start = 0;
  while (start < shorter && same(before[start], after[start])) start++;
  let end = 0;
  while (end < shorter - start && same(before[before.length - 1 - end], after[after.length - 1 - end])) end++;
  return { splice: [dropped, start, before.length - start - end, after.slice(start, after.length - end)] };
}

function recordChange(before: Record<string, unknown>, after: Record<string, unknown>, levels: number): Change {
  const gone = Object.keys(before).filter(key => !Object.hasOwn(after, key));
  const kept = Object.keys(before).filter(key => Object.hasOwn(after, key));
  const added = Object.keys(after).filter(key => !Object.hasOwn(before, key));
  const order = Object.keys(Object.fromEntries([...kept, ...added].map(key => [key, null])));
  if (!same(order, Object.keys(after))) return { set: after };
  const keys = Object.fromEntries([
    ...kept.flatMap((key): [string, Change][] => {
      const change = changeBetween(before[key], after[key], levels - 1);
      return change ? [[key, change]] : [];
    }),
    ...added.map((key): [string, Change] => [key, { set: after[key] }]),
  ]);
  return { keys, ...(gone.length ? { gone } : {}) };
}

function changeBetween(before: unknown, after: unknown, levels: number): Change | null {
  if (before === after) return null;
  if (Array.isArray(before) && Array.isArray(after)) {
    return same(before, after) ? null : listChange(before, after);
  }
  if (levels > 0 && record(before) && record(after)) {
    const change = recordChange(before, after, levels);
    return 'keys' in change && !change.gone && Object.keys(change.keys).length === 0 ? null : change;
  }
  return same(before, after) ? null : { set: after };
}

function applyChange(before: unknown, change: unknown): unknown {
  if (record(change)) {
    const { set, splice, keys, gone = [] } = change;
    if (set !== undefined) return set;
    if (Array.isArray(splice) && Array.isArray(before)) {
      const [dropped, start, removed, added] = splice as unknown[];
      if ([dropped, start, removed].every(count => Number.isSafeInteger(count) && Number(count) >= 0) && Array.isArray(added)) {
        const from = Number(dropped) + Number(start);
        const to = from + Number(removed);
        if (to <= before.length) return [...before.slice(Number(dropped), from), ...added, ...before.slice(to)];
      }
    }
    if (record(keys) && record(before) && Array.isArray(gone)) {
      const next = Object.fromEntries(Object.entries(before).filter(([key]) => !gone.includes(key)));
      for (const [key, item] of Object.entries(keys)) next[key] = applyChange(before[key], item);
      return next;
    }
  }
  throw new Error('저장된 턴의 바뀐 내용이 올바르지 않습니다.');
}

function checkpointChange(before: Checkpoint, after: Checkpoint): Change {
  const change = changeBetween(before, after, COMPARED_LEVELS) ?? { keys: {} };
  return same(applyChange(before, change), after) ? change : { set: after };
}

export function withCheckpointChanges(turns: readonly SavedTurn[]): unknown[] {
  return turns.map((turn, index) => {
    const before = turns[index - 1];
    return before ? { ...turn, checkpoint: checkpointChange(before.checkpoint, turn.checkpoint) } : turn;
  });
}

export function withWholeCheckpoints(turns: readonly unknown[]): unknown[] {
  let checkpoint: unknown;
  return turns.map((turn, index) => {
    if (!record(turn)) return turn;
    checkpoint = index === 0 ? turn['checkpoint'] : applyChange(checkpoint, turn['checkpoint']);
    return { ...turn, checkpoint };
  });
}
