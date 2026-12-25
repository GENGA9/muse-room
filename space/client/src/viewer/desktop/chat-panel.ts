// @ts-nocheck
import {
  addChatLine,
  applyReceipts,
  type ChatLine,
  type InboxReceipt,
  lastReplyAt,
  parseStoredChat,
  pendingInboxIds,
} from "./chat-log";
import { createElement } from "./dom";
import { MAX_MESSAGE_LENGTH, postToInbox } from "./inbox-client";

const STORAGE_KEY = "muse.desktop.chat";

export class ChatPanel {
  readonly element = createElement("section", { id: "chat" });
  private readonly list = createElement("ol", { id: "chat-lines" });
  private readonly status = createElement("p", { id: "chat-status" });
  private readonly input = createElement("input", {
    id: "chat-input",
    type: "text",
    maxLength: MAX_MESSAGE_LENGTH,
    placeholder: "뮤즈에게 보낼 말",
    autocomplete: "off",
  });
  private lines = parseStoredChat(localStorage.getItem(STORAGE_KEY));
  private sending = false;

  constructor(private readonly inboxUrl: string) {
    const form = createElement("form", { id: "chat-form" });
    form.append(this.input, createElement("button", { type: "submit", textContent: "보내기" }));
    this.element.append(createElement("header", { textContent: "뮤즈와 대화" }), this.list, this.status, form);
    this.element.dataset.hit = "";
    this.element.hidden = true;
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void this.send();
    });
    this.input.addEventListener("keydown", (event) => {
      if (event.key === "Escape") this.element.hidden = true;
    });
    new ResizeObserver(() => this.scrollToLatest()).observe(this.list);
    this.render();
  }

  get open(): boolean {
    return !this.element.hidden;
  }

  toggle(): void {
    this.element.hidden = !this.element.hidden;
    if (!this.open) return;
    this.scrollToLatest();
    this.input.focus();
  }

  add(line: ChatLine): void {
    this.update(addChatLine(this.lines, line));
  }

  pendingIds(): number[] {
    return pendingInboxIds(this.lines);
  }

  receive(askedIds: number[], receipts: InboxReceipt[]): number[] {
    const { lines, readAt } = applyReceipts(this.lines, askedIds, receipts);
    this.update(lines);
    return readAt;
  }

  lastReplyAt(): number {
    return lastReplyAt(this.lines);
  }

  private update(lines: ChatLine[]): void {
    if (lines === this.lines) return;
    this.lines = lines;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(lines));
    this.render();
  }

  private async send(): Promise<void> {
    const text = this.input.value.trim();
    if (!text || this.sending) return;
    this.sending = true;
    this.status.textContent = "";
    try {
      const { id, at } = await postToInbox(this.inboxUrl, text);
      this.input.value = "";
      this.add({ key: `user:${id}`, role: "user", text, at: Date.parse(at) });
    } catch (error) {
      console.warn("inbox send failed", error);
      this.status.textContent = "보내지 못했습니다. cue 서버가 켜져 있는지 확인하세요.";
    } finally {
      this.sending = false;
    }
  }

  private render(): void {
    this.list.replaceChildren(
      ...this.lines.map(({ role, text, at, receipt }) => {
        const item = createElement("li", { className: role });
        const time = new Date(at).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false });
        const meta = createElement("small");
        if (role === "user") {
          meta.append(
            createElement("span", {
              className: receipt === "read" ? "receipt read" : "receipt",
              textContent: receipt === "read" ? "읽음" : "전송됨",
            }),
          );
        }
        meta.append(createElement("time", { textContent: time }));
        item.append(createElement("p", { textContent: text }), meta);
        return item;
      }),
    );
    this.scrollToLatest();
  }

  private scrollToLatest(): void {
    this.list.scrollTop = this.list.scrollHeight;
  }
}
