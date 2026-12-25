// @ts-nocheck
export const CHAT_LINE_LIMIT = 200;

export interface ChatLine {
  key: string;
  role: "muse" | "user";
  text: string;
  at: number;
  receipt?: "read" | "gone";
}

export interface InboxReceipt {
  id: number;
  fetchedAt: string | null;
}

const USER_KEY = /^user:(\d+)$/;

function pendingInboxId({ role, key, receipt }: ChatLine): number | null {
  const match = role === "user" && !receipt ? USER_KEY.exec(key) : null;
  return match ? Number(match[1]) : null;
}

export function pendingInboxIds(lines: ChatLine[]): number[] {
  return lines.map(pendingInboxId).filter((id) => id !== null);
}

export function applyReceipts(
  lines: ChatLine[],
  askedIds: number[],
  receipts: InboxReceipt[],
): { lines: ChatLine[]; readAt: number[] } {
  const known = new Map(receipts.map(({ id, fetchedAt }) => [id, fetchedAt]));
  const readAt: number[] = [];
  let changed = false;
  const updated = lines.map((line): ChatLine => {
    const id = pendingInboxId(line);
    if (id === null || !askedIds.includes(id)) return line;
    const fetchedAt = known.get(id);
    if (fetchedAt === null) return line;
    changed = true;
    if (fetchedAt === undefined) return { ...line, receipt: "gone" };
    readAt.push(Date.parse(fetchedAt));
    return { ...line, receipt: "read" };
  });
  return { lines: changed ? updated : lines, readAt };
}

export function lastReplyAt(lines: ChatLine[]): number {
  return lines.reduce((latest, { role, at }) => (role === "muse" ? Math.max(latest, at) : latest), 0);
}

export function addChatLine(lines: ChatLine[], line: ChatLine): ChatLine[] {
  if (lines.some((existing) => existing.key === line.key)) return lines;
  return [...lines, line].sort((first, second) => first.at - second.at).slice(-CHAT_LINE_LIMIT);
}

function isChatLine(value: unknown): value is ChatLine {
  if (typeof value !== "object" || value === null) return false;
  const { key, role, text, at } = value as Record<string, unknown>;
  return (
    typeof key === "string" && (role === "muse" || role === "user") && typeof text === "string" && Number.isFinite(at)
  );
}

export function parseStoredChat(stored: string | null): ChatLine[] {
  try {
    const value: unknown = JSON.parse(stored ?? "[]");
    return Array.isArray(value) ? value.filter(isChatLine).slice(-CHAT_LINE_LIMIT) : [];
  } catch {
    return [];
  }
}
