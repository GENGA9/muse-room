// @ts-nocheck
import type { ChatLine } from "../desktop/chat-log";

export type ReceiptState = "sent" | "read" | "gone";

export interface DayRow {
  kind: "day";
  key: string;
  at: number;
}

export interface LineRow {
  kind: "line";
  key: string;
  line: ChatLine;
  first: boolean;
  last: boolean;
  receipt?: ReceiptState;
}

export type ChatRow = DayRow | LineRow;

const MINUTE_MS = 60_000;

const sameGroup = (a: ChatLine, b: ChatLine): boolean =>
  a.role === b.role && Math.floor(a.at / MINUTE_MS) === Math.floor(b.at / MINUTE_MS);

const receiptOf = (line: ChatLine): ReceiptState => line.receipt ?? "sent";

function groupRows(group: ChatLine[]): LineRow[] {
  const mixed = group.some((line) => receiptOf(line) !== receiptOf(group[0]));
  return group.map((line, index) => {
    const last = index === group.length - 1;
    return {
      kind: "line",
      key: line.key,
      line,
      first: index === 0,
      last,
      ...(line.role === "user" && (last || mixed) && { receipt: receiptOf(line) }),
    };
  });
}

export function countBelow(
  count: number,
  following: boolean,
  before: readonly ChatLine[],
  after: readonly ChatLine[],
): number {
  if (following) return 0;
  const known = new Set(before.map(({ key }) => key));
  return count + after.filter(({ key, role }) => role === "muse" && !known.has(key)).length;
}

export function arrangeChat(lines: readonly ChatLine[]): ChatRow[] {
  const groups: ChatLine[][] = [];
  for (const line of lines) {
    const group = groups.at(-1);
    if (group && sameGroup(group[0], line)) group.push(line);
    else groups.push([line]);
  }
  let shownDay = "";
  return groups.flatMap((group): ChatRow[] => {
    const { at } = group[0];
    const day = new Date(at).toDateString();
    if (day === shownDay) return groupRows(group);
    shownDay = day;
    return [{ kind: "day", key: `day:${day}`, at }, ...groupRows(group)];
  });
}
