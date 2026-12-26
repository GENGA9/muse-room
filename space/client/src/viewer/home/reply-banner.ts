// @ts-nocheck
import { createElement } from "../desktop/dom";
import type { RoomReplyNotice } from "./room-transport";

export interface ReplyBannerHandle {
  show(notice: RoomReplyNotice, onRetry?: () => void): void;
  clear(): void;
  dispose(): void;
}

export function mountReplyBanner(container: HTMLElement, id = "reply-banner"): ReplyBannerHandle {
  const banner = createElement("div", { id, className: "reply-banner", hidden: true });
  banner.setAttribute("role", "status");
  const text = createElement("span", { className: "reply-banner-text" });
  const retryButton = createElement("button", {
    type: "button",
    className: "reply-banner-retry",
    textContent: "다시 보내기",
    hidden: true,
  });
  let retryHandler: (() => void) | null = null;

  retryButton.addEventListener("click", () => {
    const fn = retryHandler;
    clear();
    fn?.();
  });

  banner.append(text, retryButton);
  container.append(banner);

  const clear = () => {
    retryHandler = null;
    banner.hidden = true;
    text.textContent = "";
    retryButton.hidden = true;
  };

  return {
    show(notice, onRetry) {
      if (notice.kind === "clear") {
        clear();
        return;
      }
      text.textContent = notice.message;
      retryHandler = onRetry ?? null;
      retryButton.hidden = !retryHandler;
      banner.hidden = false;
    },
    clear,
    dispose() {
      clear();
      banner.remove();
    },
  };
}
