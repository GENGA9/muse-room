import { applyActorReply, restoreSession, serializeSession } from './session';
import type { ApplyResult, RoleplaySession, TurnInputs } from './session';

export interface SessionStore {
  read(sessionId: string): Promise<string | null>;
  compareAndSwap(input: { sessionId: string; expectedRevision: number; json: string }): Promise<boolean>;
}

export async function loadSession(store: SessionStore, sessionId: string): Promise<RoleplaySession> {
  const json = await store.read(sessionId);
  if (json === null) throw new Error('세션을 찾을 수 없습니다.');
  const session = restoreSession(json);
  if (session.id !== sessionId) throw new Error('저장된 세션 ID가 일치하지 않습니다.');
  return session;
}

export function commitSession(store: SessionStore, current: RoleplaySession, next: RoleplaySession): Promise<boolean> {
  if (current === next) return Promise.resolve(true);
  if (next.id !== current.id || next.revision !== current.revision + 1) {
    throw new Error('세션 전이의 ID 또는 revision이 올바르지 않습니다.');
  }
  return store.compareAndSwap({ sessionId: current.id, expectedRevision: current.revision, json: serializeSession(next) });
}

export async function applyStoredActorReply(store: SessionStore, sessionId: string,
  input: TurnInputs & { revision: number; reply: unknown }): Promise<ApplyResult> {
  const current = await loadSession(store, sessionId);
  const result = applyActorReply(current, input);
  if (await commitSession(store, current, result.session)) return result;
  const latest = await loadSession(store, sessionId);
  return { session: latest, status: 'stale', rejected: [], firedRules: [], notifications: [] };
}
