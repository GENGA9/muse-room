// @ts-nocheck
import type { InboxReceipt } from "./chat-log";

const POLL_INTERVAL_MS = 1000;
const REQUEST_TIMEOUT_MS = 2000;

export interface ReceiptLog {
  pendingIds(): number[];
  receive(askedIds: number[], receipts: InboxReceipt[]): number[];
}

export function watchReadReceipts(statusUrl: string, log: ReceiptLog, onRead: (readAt: number) => void): void {
  const poll = async () => {
    const askedIds = log.pendingIds();
    try {
      if (askedIds.length > 0) {
        const url = `${statusUrl}?after=${Math.min(...askedIds) - 1}`;
        const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
        if (response.ok) {
          const { messages } = (await response.json()) as { messages: InboxReceipt[] };
          const readAt = log.receive(askedIds, messages);
          if (readAt.length > 0) onRead(Math.max(...readAt));
        }
      }
    } catch (error) {
      console.debug("inbox status unavailable", error);
    }
    window.setTimeout(poll, POLL_INTERVAL_MS);
  };

  void poll();
}
