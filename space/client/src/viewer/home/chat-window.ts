// @ts-nocheck
import {
  addChatLine,
  applyReceipts,
  CHAT_LINE_LIMIT,
  type ChatLine,
  type InboxReceipt,
  lastReplyAt,
  parseStoredChat,
  pendingInboxIds,
} from "../desktop/chat-log";
import { createElement } from "../desktop/dom";
import { MAX_MESSAGE_LENGTH, postToInbox } from "../desktop/inbox-client";
import type { ReceiptLog } from "../desktop/read-receipts";
import { AttachmentGallery, type AttachedLine, type AttachmentDesk, type AttachmentInfo, attachmentsOf, AttachmentTray, PictureShelf } from "./chat-attachments";
import { arrangeChat, type ChatRow, countBelow, type LineRow } from "./chat-timeline";
import { sendDraft } from "./draft-send";
import { icon, type IconName } from "./icons";
import { badgeText } from "./menu";
import portrait from "./muse-portrait.webp";
import { describeReply, ReplyIndicator, type ReplyActivity, type ReplyDisplay, type ReplyTiming } from "./reply-activity";
import { isStorageHydrated, readRawStored, writeRawStored } from "./storage";
import { formatDate, formatTime } from "./time-format";

const STORAGE_KEY = "muse.home.chat";
const SEEN_KEY = "muse.home.chat-seen";

const RECEIPT_TEXT = { sent: "전송됨", read: "읽음", gone: "기록 없음" } as const;
const BOTTOM_SLACK = 24;
const TURN_LINE = /^(?:user:|muse:space-)(\d+)(?:-(\d+):|$)/;

interface ShownRow {
  element: HTMLLIElement;
  signature: string;
}

export type ChatSender = (text: string, attachmentIds?: readonly string[]) => Promise<{ id: number; at: string }>;

export interface ChatHost {
  sendFailed?: string;
  attachments?: AttachmentDesk;
  replyTiming?: ReplyTiming;
  onReplyActivity?(display: ReplyDisplay | null): void;
  isOpen(): boolean;
  onUnseen(count: number): void;
  onTyping(): void;
  onBack(): void;
}

function createIconButton(className: string, label: string, iconName: IconName, onClick: () => void): HTMLButtonElement {
  const button = createElement("button", { type: "button", className, title: label, ariaLabel: label });
  button.innerHTML = icon(iconName);
  button.addEventListener("click", onClick);
  return button;
}

const createFace = (src: string) => createElement("img", { className: "chat-face", src, alt: "" });

const signatureOf = (row: ChatRow): string =>
  row.kind === "day"
    ? row.key
    : [row.first, row.last, row.receipt, row.line.text, row.line.at, ...attachmentsOf(row.line).map(({ id }) => id)].join("\u0000");

function turnPlace({ key }: ChatLine): { turn: number; seq: number } | null {
  const [, turn, seq] = TURN_LINE.exec(key) ?? [];
  return turn === undefined ? null : { turn: Number(turn), seq: Number(seq ?? 0) };
}

function lineIdentity(line: ChatLine): string {
  const place = turnPlace(line);
  return place ? `turn:${place.turn}:${place.seq}` : line.key;
}

function compareLines(first: ChatLine, second: ChatLine): number {
  if (first.at !== second.at) return first.at - second.at;
  const before = turnPlace(first);
  const after = turnPlace(second);
  return before && after ? before.turn - after.turn || before.seq - after.seq : 0;
}

export function mergeHistory(shown: readonly ChatLine[], history: readonly ChatLine[]): ChatLine[] {
  const merged = new Map(shown.map((line) => [lineIdentity(line), line]));
  for (const line of history) {
    const receipt = line.receipt ?? merged.get(lineIdentity(line))?.receipt;
    merged.set(lineIdentity(line), receipt ? { ...line, receipt } : line);
  }
  return [...merged.values()].sort(compareLines).slice(-CHAT_LINE_LIMIT);
}

export class ChatWindow implements ReceiptLog {
  readonly element = createElement("div", { className: "chat" });
  private readonly list = createElement("ol", { className: "chat-lines" });
  private readonly replyActivities = new Map<string, ReplyActivity & { anchor?: string }>();
  private readonly sendingLines = new Map<string, AttachedLine>();
  private readonly replyRows = new Map<string, { row: HTMLLIElement; face: HTMLImageElement; indicator: ReplyIndicator }>();
  private nextSendingId = 0;
  private replyTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly status = createElement("p", { className: "form-error" });
  private readonly historyProblem = createElement("p", { className: "form-error" });
  private readonly input = createElement("input", {
    type: "text",
    maxLength: MAX_MESSAGE_LENGTH,
    placeholder: "뮤즈에게 보낼 말",
    ariaLabel: "뮤즈에게 보낼 말",
    autocomplete: "off",
  });
  private readonly sendButton = createElement("button", { type: "submit", textContent: "보내기" });
  private readonly latest = createIconButton("chat-latest", "최신으로", "down", () => this.followLatest());
  private readonly belowBadge = createElement("em", { hidden: true });
  private below = 0;
  private readonly shown = new Map<string, ShownRow>();
  private following = true;
  private face: string = portrait;
  private readonly headFace = createFace(portrait);
  private readonly headName = createElement("b");
  private lines = parseStoredChat(readRawStored(STORAGE_KEY));
  private seenAt = Number(readRawStored(SEEN_KEY)) || 0;
  private readonly sendMessage: ChatSender;
  private readonly retryBar = createElement("div", { className: "chat-retry", hidden: true });
  private readonly retryReason = createElement("span");
  private readonly retryButton = createElement("button", { type: "button", className: "secondary", textContent: "다시 보내기" });
  private retryAction: (() => void) | null = null;
  private readonly tray: AttachmentTray | null = null;
  private readonly gallery: AttachmentGallery | null = null;

  constructor(
    inbox: string | ChatSender,
    private speakerName: string,
    private readonly host: ChatHost,
  ) {
    this.sendMessage = typeof inbox === "string" ? (text) => postToInbox(inbox, text) : inbox;
    this.input.addEventListener("input", () => host.onTyping());
    this.input.dataset.firstFocus = "";
    for (const notice of [this.status, this.historyProblem]) notice.setAttribute("role", "status");
    const head = createElement("header", { className: "chat-head" });
    head.append(
      createIconButton("chat-back", "뒤로", "back", () => host.onBack()),
      this.headFace,
      this.headName,
    );
    this.headName.textContent = speakerName;
    const feed = createElement("div", { className: "chat-feed" });
    this.latest.hidden = true;
    this.latest.append(this.belowBadge);
    feed.append(this.list, this.latest);
    const form = createElement("form", { className: "entry-form" });
    form.append(this.input, this.sendButton);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void this.send();
    });
    for (const button of [this.sendButton, this.latest]) {
      button.addEventListener("pointerdown", (event) => event.preventDefault());
    }
    this.list.addEventListener("scroll", () => {
      const below = this.list.scrollHeight - this.list.scrollTop - this.list.clientHeight;
      this.setFollowing(below <= BOTTOM_SLACK);
    });
    this.retryButton.addEventListener("click", () => {
      const action = this.retryAction;
      this.clearRetry();
      action?.();
    });
    this.retryBar.append(this.retryReason, this.retryButton);
    this.element.append(head, this.historyProblem, feed, this.retryBar, this.status, form);
    if (host.attachments) {
      const shelf = new PictureShelf(host.attachments);
      this.gallery = new AttachmentGallery(shelf);
      this.tray = new AttachmentTray(host.attachments, shelf);
      form.prepend(this.tray.button, this.tray.picker);
      form.before(this.tray.element);
      this.element.append(this.gallery.viewer);
      this.takeFiles(this.tray);
    }
    new ResizeObserver(() => {
      if (this.following) this.scrollToLatest();
    }).observe(this.list);
    this.render(false);
  }

  showSpeaker(name: string, face: string = portrait): void {
    if (name === this.speakerName && face === this.face) return;
    this.speakerName = name;
    this.face = face;
    this.headName.textContent = name;
    this.headFace.src = face;
    this.input.placeholder = this.input.ariaLabel = `${name}에게 보낼 말`;
    this.shown.clear();
    this.render(false);
  }

  reloadSeen(): void {
    this.seenAt = Number(readRawStored(SEEN_KEY)) || 0;
    if (this.host.isOpen()) this.recordSeen();
    else this.reportUnseen();
  }

  add(line: ChatLine): void {
    this.update(addChatLine(this.lines, line));
  }

  addHistory(history: readonly ChatLine[]): void {
    this.historyProblem.textContent = "";
    this.update(mergeHistory(this.lines, history), false);
  }

  showTurn(id: number, activity: ReplyActivity | null, lines?: ChatLine[]): void {
    const key = `turn:${id}`;
    if (activity) this.replyActivities.set(key, activity);
    else this.replyActivities.delete(key);
    if (lines) this.addHistory(lines);
    this.refreshReplyActivity();
  }

  beginRetry(id: number | undefined): () => void {
    const timing = this.host.replyTiming;
    const anchor = id === undefined ? undefined : `turn:${id}`;
    const active = anchor ? this.replyActivities.get(anchor) : undefined;
    if (!timing || (active && describeReply(active, timing))) return () => {};
    const at = timing.now();
    const key = `retry:${++this.nextSendingId}`;
    this.replyActivities.set(key, { startedAt: at, quietSince: at, anchor });
    this.refreshReplyActivity();
    return () => {
      this.replyActivities.delete(key);
      this.refreshReplyActivity();
    };
  }

  stopReplyActivity(): void {
    clearTimeout(this.replyTimer);
    this.replyActivities.clear();
  }

  private refreshReplyActivity(): void {
    clearTimeout(this.replyTimer);
    this.render(false);
    const timing = this.host.replyTiming;
    if (!timing) return;
    const sorted = [...this.replyActivities.values()].sort((a, b) => b.startedAt - a.startedAt);
    const display = sorted.map((activity) => describeReply(activity, timing)).find((progress) => progress !== null) ?? null;
    this.host.onReplyActivity?.(display);
    if (display) this.replyTimer = setTimeout(() => this.refreshReplyActivity(), 1000);
  }

  showHistoryProblem(): void {
    this.historyProblem.textContent = "지난 대화를 불러오지 못했습니다. 방을 새로 열어 주세요.";
    this.render(false);
  }

  replaceLines(lines: ChatLine[]): void {
    this.lines = lines;
    writeRawStored(STORAGE_KEY, JSON.stringify(lines));
    this.render(false);
    if (this.host.isOpen()) this.recordSeen();
    else this.reportUnseen();
  }

  showRetry(reason: string, onRetry?: () => void): void {
    this.retryReason.textContent = reason;
    this.retryAction = onRetry ?? null;
    this.retryButton.hidden = !onRetry;
    this.retryBar.hidden = false;
  }

  clearRetry(): void {
    this.retryAction = null;
    this.retryBar.hidden = true;
    this.retryReason.textContent = "";
  }

  markSeen(): void {
    this.recordSeen();
    this.followLatest();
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

  reportUnseen(): void {
    const count = isStorageHydrated()
      ? this.lines.filter(({ role, at }) => role === "muse" && at > this.seenAt).length
      : 0;
    this.host.onUnseen(count);
  }

  private update(lines: ChatLine[], animate = this.host.isOpen()): void {
    if (lines === this.lines) return;
    this.showBelow(countBelow(this.below, this.following, this.lines, lines));
    this.lines = lines;
    writeRawStored(STORAGE_KEY, JSON.stringify(lines));
    this.render(animate);
    if (this.host.isOpen()) this.recordSeen();
    else this.reportUnseen();
  }

  private recordSeen(): void {
    const latest = lastReplyAt(this.lines);
    if (latest > this.seenAt) {
      this.seenAt = latest;
      writeRawStored(SEEN_KEY, String(this.seenAt));
    }
    this.reportUnseen();
  }

  async deliver(text: string, attachments: readonly AttachmentInfo[] = []): Promise<void> {
    const timing = this.host.replyTiming;
    const key = `sending:${++this.nextSendingId}`;
    if (timing) {
      const at = timing.now();
      this.sendingLines.set(key, { key, role: "user", text, at, attachments });
      this.replyActivities.set(key, { startedAt: at, quietSince: at });
      this.refreshReplyActivity();
    }
    try {
      const { id, at } = await this.sendMessage(text, attachments.map((attachment) => attachment.id));
      const line: AttachedLine = { key: `user:${id}`, role: "user", text, at: Date.parse(at), ...(attachments.length > 0 && { attachments }) };
      if (!timing) this.setFollowing(true);
      if (!this.lines.some((stored) => stored.key === line.key)) this.add(line);
    } finally {
      if (timing) {
        this.sendingLines.delete(key);
        this.replyActivities.delete(key);
        this.refreshReplyActivity();
      }
    }
  }

  private takeFiles(tray: AttachmentTray): void {
    const { element } = this;
    const carriesFiles = ({ dataTransfer }: DragEvent) => dataTransfer?.types.includes("Files") ?? false;
    const showDropping = (dropping: boolean) => element.toggleAttribute("data-dropping", dropping);
    element.addEventListener("paste", (event) => {
      const files = Array.from(event.clipboardData?.files ?? []);
      if (files.length === 0 || event.clipboardData?.getData("text/plain").trim()) return;
      event.preventDefault();
      tray.add(files);
    });
    element.addEventListener("dragover", (event) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      showDropping(true);
    });
    element.addEventListener("dragleave", ({ relatedTarget }) => {
      if (!element.contains(relatedTarget as Node | null)) showDropping(false);
    });
    element.addEventListener("drop", (event) => {
      showDropping(false);
      if (!carriesFiles(event)) return;
      event.preventDefault();
      tray.add(Array.from(event.dataTransfer?.files ?? []));
    });
  }

  private async sendWithAttachments(tray: AttachmentTray): Promise<void> {
    if (!(await tray.settle())) {
      this.status.textContent = "올리지 못한 첨부가 있습니다. 다시 시도하거나 빼고 보내 주세요.";
      return;
    }
    const attachments = tray.ready;
    if (!this.input.value.trim() && attachments.length === 0) return;
    tray.element.inert = true;
    try {
      await sendDraft(this.input, (text) => this.deliver(text, attachments));
      tray.release(attachments);
    } finally {
      tray.element.inert = false;
    }
  }

  private async send(): Promise<void> {
    const tray = this.tray?.isEmpty === false ? this.tray : null;
    if (!(tray || this.input.value.trim()) || this.sendButton.disabled) return;
    if (document.activeElement === this.sendButton) this.input.focus();
    this.sendButton.disabled = true;
    this.status.textContent = "";
    try {
      if (tray) await this.sendWithAttachments(tray);
      else await sendDraft(this.input, (text) => this.deliver(text));
    } catch (error) {
      console.warn("inbox send failed", error);
      this.status.textContent = this.host.sendFailed ?? "보내지 못했습니다. 아바타 서버가 켜져 있는지 확인하세요.";
    } finally {
      this.sendButton.disabled = false;
    }
  }

  private render(animate: boolean): void {
    if (this.lines.length === 0 && this.sendingLines.size === 0) {
      this.shown.clear();
      this.list.replaceChildren(
        ...(this.historyProblem.textContent ? [] : [createElement("li", { className: "empty", textContent: "아직 나눈 대화가 없습니다." })]),
      );
      return;
    }
    const anchor = this.following ? undefined : this.topmostShown();
    const offset = anchor ? anchor.offsetTop - this.list.scrollTop : 0;
    const rows = arrangeChat([...this.lines, ...this.sendingLines.values()]);
    const lastRows = new Map<string, string>();
    for (const row of rows) {
      if (row.kind !== "line") continue;
      const place = turnPlace(row.line);
      lastRows.set(place ? `turn:${place.turn}` : row.line.key, row.key);
    }
    const replies = new Map<string, HTMLLIElement>();
    const timing = this.host.replyTiming;
    for (const [key, activity] of this.replyActivities) {
      const after = lastRows.get(activity.anchor ?? key);
      const display = timing && describeReply(activity, timing);
      if (after && display) replies.set(after, this.showReplyRow(key, display));
    }
    const elements = rows.flatMap((row) => {
      const element = this.showRow(row, animate);
      const reply = replies.get(row.key);
      return reply ? [element, reply] : [element];
    });
    for (const key of this.replyRows.keys()) if (!this.replyActivities.has(key)) this.replyRows.delete(key);
    const keys = new Set(rows.map(({ key }) => key));
    for (const key of this.shown.keys()) if (!keys.has(key)) this.shown.delete(key);
    const kept = new Set<Element>(elements);
    for (const child of Array.from(this.list.children)) if (!kept.has(child)) child.remove();
    elements.forEach((element, index) => {
      if (this.list.children[index] !== element) this.list.insertBefore(element, this.list.children[index] ?? null);
    });
    if (this.following) this.scrollToLatest();
    else if (anchor?.isConnected) this.list.scrollTop = anchor.offsetTop - offset;
  }

  private showReplyRow(key: string, display: ReplyDisplay): HTMLLIElement {
    let shown = this.replyRows.get(key);
    if (!shown) {
      const row = createElement("li", { className: "chat-line muse chat-reply-progress" });
      const face = createFace(this.face);
      const indicator = new ReplyIndicator();
      row.append(face, indicator.element);
      shown = { row, face, indicator };
      this.replyRows.set(key, shown);
    }
    if (shown.face.getAttribute("src") !== this.face) shown.face.src = this.face;
    shown.indicator.show(display);
    return shown.row;
  }

  private topmostShown(): HTMLElement | undefined {
    const edge = this.list.scrollTop;
    return (Array.from(this.list.children) as HTMLElement[]).find(
      (child) => child.offsetTop + child.offsetHeight > edge && child.classList.contains("chat-line"),
    );
  }

  private showRow(row: ChatRow, animate: boolean): HTMLLIElement {
    const signature = signatureOf(row);
    const known = this.shown.get(row.key);
    if (known?.signature === signature) return known.element;
    const element = known?.element ?? createElement("li");
    if (!known && animate && row.kind === "line") {
      element.classList.add("fresh");
      element.addEventListener("animationend", () => element.classList.remove("fresh"));
    }
    if (row.kind === "day") {
      element.className = "chat-day";
      element.replaceChildren(createElement("span", { textContent: formatDate(row.at) }));
    } else this.fillLine(element, row);
    this.shown.set(row.key, { element, signature });
    return element;
  }

  private fillLine(element: HTMLLIElement, { line, first, last, receipt }: LineRow): void {
    element.classList.add("chat-line");
    element.classList.toggle("muse", line.role === "muse");
    element.classList.toggle("user", line.role === "user");
    element.classList.toggle("first", first);
    const meta = createElement("small", { className: "chat-meta" });
    if (receipt) {
      const mark = createElement("span", { className: "receipt", textContent: RECEIPT_TEXT[receipt] });
      mark.dataset.state = receipt;
      meta.append(mark);
    }
    if (last) meta.append(createElement("time", { textContent: formatTime(line.at) }));
    const row = createElement("div", { className: "chat-row" });
    const bubble = this.createBubble(line);
    if (line.role === "user") row.append(meta, bubble);
    else row.append(bubble, meta);
    const said = createElement("div", { className: "chat-said" });
    if (line.role === "muse" && first) {
      said.append(createElement("b", { className: "chat-name", textContent: this.speakerName }));
    }
    said.append(row);
    element.replaceChildren(...(line.role === "muse" && first ? [createFace(this.face), said] : [said]));
  }

  private createBubble(line: ChatLine): HTMLElement {
    const words = createElement("p", { textContent: line.text });
    const attachments = attachmentsOf(line);
    if (!this.gallery || attachments.length === 0) return words;
    const bundle = createElement("div", { className: "chat-bundle" });
    bundle.append(this.gallery.show(attachments), ...(line.text ? [words] : []));
    return bundle;
  }

  private setFollowing(following: boolean): void {
    this.following = following;
    this.latest.hidden = following;
    this.showBelow(countBelow(this.below, following, this.lines, this.lines));
  }

  private showBelow(count: number): void {
    this.below = count;
    this.belowBadge.hidden = count === 0;
    this.belowBadge.textContent = badgeText(count);
    this.latest.ariaLabel = count === 0 ? "최신으로" : `최신으로, 새 말 ${count}개`;
  }

  private followLatest(): void {
    this.setFollowing(true);
    this.scrollToLatest();
  }

  private scrollToLatest(): void {
    this.list.scrollTop = this.list.scrollHeight;
  }
}
