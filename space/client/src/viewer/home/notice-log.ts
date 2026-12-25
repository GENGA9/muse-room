// @ts-nocheck
import { isRecord } from "./storage";

export type NoticeKind = "line" | "offline" | "online" | "voice" | "app";

export interface Notice {
  key: string;
  kind: NoticeKind;
  text: string;
  at: number;
}

export interface NoticeLog {
  notices: Notice[];
  seenAt: number;
  clearedAt: number;
}

export const NOTICE_LIMIT = 100;

const KINDS: readonly NoticeKind[] = ["line", "offline", "online", "voice", "app"];
const EMPTY_LOG: NoticeLog = { notices: [], seenAt: 0, clearedAt: 0 };

export function addNotice(log: NoticeLog, notice: Notice): NoticeLog {
  if (notice.at <= log.clearedAt || log.notices.some(({ key }) => key === notice.key)) return log;
  const notices = [...log.notices, notice].sort((first, second) => first.at - second.at).slice(-NOTICE_LIMIT);
  return { ...log, notices };
}

export function unseenCount({ notices, seenAt }: NoticeLog): number {
  return notices.filter(({ at }) => at > seenAt).length;
}

export function markSeen(log: NoticeLog, now?: number): NoticeLog {
  if (unseenCount(log) === 0) return log;
  const latest = log.notices.reduce((max, { at }) => Math.max(max, at), log.seenAt);
  return { ...log, seenAt: latest > 0 ? latest : (now ?? log.seenAt) };
}

export function clearNotices(now: number): NoticeLog {
  return { notices: [], seenAt: now, clearedAt: now };
}

function isNotice(value: unknown): value is Notice {
  return (
    isRecord(value) &&
    typeof value.key === "string" &&
    KINDS.some((kind) => kind === value.kind) &&
    typeof value.text === "string" &&
    Number.isFinite(value.at)
  );
}

export function parseNoticeLog(stored: unknown): NoticeLog {
  if (!isRecord(stored) || !Array.isArray(stored.notices)) return EMPTY_LOG;
  return {
    notices: stored.notices.filter(isNotice).slice(-NOTICE_LIMIT),
    seenAt: Number(stored.seenAt) || 0,
    clearedAt: Number(stored.clearedAt) || 0,
  };
}
