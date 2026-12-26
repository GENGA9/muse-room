// @ts-nocheck
import type { RoomInbox, RoomReplyNotice } from "./room-transport";

export interface SaveNoticeSource {
  onSaveNotice?(listener: (message: string | null) => void): () => void;
}

export interface ReplyNoticeView {
  show(notice: RoomReplyNotice, resend?: () => void): void;
  clear(): void;
}

export interface ReplyNoticeOptions {
  sendFailed: string | undefined;
  onTrouble(): void;
}

const SEND_FAILED = "보내지 못했습니다. 연결을 확인하세요.";

export function connectReplyNotices(
  inbox: Pick<RoomInbox, "onReplyNotice" | "retry">,
  views: readonly ReplyNoticeView[],
  { sendFailed = SEND_FAILED, onTrouble }: ReplyNoticeOptions,
): () => void {
  let shown: RoomReplyNotice | null = null;
  let stopped = false;

  const clear = () => {
    shown = null;
    for (const view of views) view.clear();
  };

  const show = (notice: RoomReplyNotice) => {
    if (stopped) return;
    shown = notice;
    const resend = notice.retryText && inbox.retry ? () => void sendAgain(notice, notice.retryText!) : undefined;
    for (const view of views) view.show(notice, resend);
  };

  const sendAgain = async (notice: RoomReplyNotice, text: string) => {
    clear();
    try {
      await inbox.retry!(text, notice.turnId);
    } catch (error) {
      console.warn("inbox retry failed", error);
      show({ ...notice, kind: "error", message: sendFailed });
    }
  };

  const stopListening = inbox.onReplyNotice?.((notice) => {
    if (notice.kind !== "clear") {
      onTrouble();
      show(notice);
    } else if (notice.turnId === undefined || notice.turnId === shown?.turnId) clear();
  });

  return () => {
    stopped = true;
    stopListening?.();
  };
}
