// @ts-nocheck
import { createElement } from "../desktop/dom";
import { MAX_MESSAGE_LENGTH } from "../desktop/inbox-client";
import { REST_CLIP } from "./clip-choice";
import type { ConnectionState } from "./connection";
import { DialogueFlow, type DialogueFrame, type HomeSpokenLine } from "./dialogue-flow";
import { chooseFocusAfterClose, isTextInput } from "./dialogue-focus";
import { describeStatus, type MuseSigns } from "./dialogue-status";
import { ReplyIndicator, type ReplyDisplay } from "./reply-activity";
import { sendDraft } from "./draft-send";
import type { LineBubble } from "./home-lines";
import { icon, type IconName } from "./icons";
import { readStored, writeStored } from "./storage";

const TUCKED_KEY = "muse.home.dialogue-tucked";
const MOST_LINES = 3;
const NOTE_MS = 2500;
const SEND_FAILED = { short: "전송 실패 · 서버 확인", full: "보내지 못했습니다. 아바타 서버가 켜져 있는지 확인하세요." };

export interface DialogueRehearsal {
  say(text: string): void;
  hush(): void;
  end(): void;
}

export interface DialogueHost {
  sendFailed?: { short: string; full: string };
  send(text: string): Promise<void>;
  onTyping(): void;
  openHistory(): void;
}

function createAction(name: string, iconName: IconName, onClick: () => void): HTMLButtonElement {
  const button = createElement("button", { type: "button", className: "talk-action", title: name, ariaLabel: name });
  button.innerHTML = icon(iconName);
  button.append(createElement("span", { textContent: name }));
  button.addEventListener("click", onClick);
  return button;
}

function setConcealed(element: HTMLElement, concealed: boolean): void {
  element.inert = concealed;
  if (concealed) element.setAttribute("aria-hidden", "true");
  else element.removeAttribute("aria-hidden");
}

export class Dialogue implements LineBubble {
  private readonly band = createElement("div", { className: "talk-band" });
  private readonly status = createElement("small", { className: "talk-status" });
  private readonly replyProgress = new ReplyIndicator();
  private readonly tuckedProgress = new ReplyIndicator();
  private readonly body = createElement("div", { className: "talk-body", tabIndex: -1, ariaLabel: "대사 넘기기" });
  private readonly said = createElement("span");
  private readonly unsaid = createElement("span", { className: "talk-unsaid" });
  private readonly ruler = createElement("p", { className: "talk-line talk-ruler" });
  private readonly pageCount = createElement("small", { className: "talk-pages" });
  private readonly announcer = createElement("p", { className: "talk-announcer" });
  private readonly replyForm = createElement("form", { className: "talk-reply", hidden: true });
  private readonly replyInput = createElement("input", {
    type: "text",
    maxLength: MAX_MESSAGE_LENGTH,
    placeholder: "뮤즈에게 보낼 말",
    ariaLabel: "뮤즈에게 답하기",
    autocomplete: "off",
  });
  private readonly sendButton = createElement("button", { type: "submit", textContent: "보내기" });
  private readonly replyButton = createAction("답하기", "reply", () => this.showReply(!this.element.hasAttribute("data-replying")));
  private readonly tuckButton = createAction("접기", "fold", () => this.tuck(true));
  private readonly openButton = createElement("button", { type: "button", className: "talk-open", ariaLabel: "대사창 열기", title: "대사창 열기" });
  private readonly nameRibbon = createElement("b", { className: "name-ribbon" });
  private readonly reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  private readonly signs: MuseSigns = { clip: REST_CLIP, typing: false, connection: "checking" };
  private readonly flow = new DialogueFlow({
    fits: (page) => this.fits(page),
    isInstant: () => this.reducedMotion.matches,
    open: (line) => this.open(line),
    draw: (frame) => this.draw(frame),
    close: () => this.close(),
  });
  private noteTimer: ReturnType<typeof setTimeout> | undefined;
  private closingByKeyboard = false;

  constructor(
    private readonly element: HTMLElement,
    speakerName: string,
    private readonly host: DialogueHost,
  ) {
    this.build(speakerName);
    this.hideClosed();
    this.listen();
    this.reload();
    this.showStatus();
    element.hidden = false;
    new ResizeObserver(() => this.flow.relayout()).observe(this.body);
    void document.fonts.ready.then(() => this.flow.relayout());
  }

  showSpeaker(name: string): void {
    this.nameRibbon.textContent = name;
    this.openButton.innerHTML = icon("unfold");
    this.openButton.append(name, this.tuckedProgress.element);
    this.replyInput.placeholder = `${name}에게 보낼 말`;
    this.replyInput.ariaLabel = `${name}에게 답하기`;
  }

  reload(): void {
    this.tuck(readStored(TUCKED_KEY) === true, false);
  }

  get speaking(): boolean {
    return this.flow.speaking;
  }

  hear(line: HomeSpokenLine, ageSeconds: number, voice: Promise<unknown> | null): void {
    this.flow.hear(line, ageSeconds, voice);
  }

  voiceTimed(audioUrl: string, seconds: number, startedAt: number): void {
    this.flow.voiceTimed(audioUrl, seconds, startedAt);
  }

  rehearse(): DialogueRehearsal {
    const wasTucked = this.element.hasAttribute("data-tucked");
    this.tuck(false, false);
    return {
      say: (text) => this.flow.hear({ text, holdSec: 0 }, 0, null),
      hush: () => this.flow.dismiss(),
      end: () => {
        this.flow.dismiss();
        this.tuck(wasTucked, false);
      },
    };
  }

  showClip(clip: string): void {
    this.signs.clip = clip;
    this.showStatus();
  }

  showConnection(connection: ConnectionState): void {
    this.signs.connection = connection;
    this.showStatus();
  }

  showReplyProgress(display: ReplyDisplay | null): void {
    this.element.toggleAttribute("data-reply-progress", display !== null);
    this.replyProgress.show(display);
    this.tuckedProgress.show(display);
  }

  private build(speakerName: string): void {
    this.body.setAttribute("role", "button");
    this.announcer.setAttribute("aria-live", "polite");
    this.ruler.ariaHidden = "true";
    const line = createElement("p", { className: "talk-line", ariaHidden: "true" });
    line.append(this.said, this.unsaid);
    const next = createElement("span", { className: "talk-next", ariaHidden: "true" });
    next.append(this.pageCount, createElement("i"));
    this.body.append(line, this.ruler, next);

    this.replyForm.append(this.replyInput, this.sendButton);
    const actions = createElement("div", { className: "talk-actions" });
    actions.append(this.replyButton, createAction("지난 대사", "history", () => this.host.openHistory()), this.tuckButton);
    const head = createElement("div", { className: "talk-head" });
    this.nameRibbon.textContent = speakerName;
    head.append(this.nameRibbon, this.status, this.replyProgress.element, this.replyForm, actions);
    this.band.append(head, this.body);
    this.openButton.innerHTML = icon("unfold");
    this.openButton.append(speakerName, this.tuckedProgress.element);
    this.element.append(this.band, this.openButton, this.announcer);
    this.replyButton.setAttribute("aria-expanded", "false");
  }

  private listen(): void {
    this.band.addEventListener("click", ({ target }) => {
      if (!(target as Element).closest("button, form")) this.flow.press();
    });
    this.body.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      if (event.repeat) return;
      this.closingByKeyboard = true;
      try {
        this.flow.press();
      } finally {
        this.closingByKeyboard = false;
      }
    });
    this.openButton.addEventListener("click", () => {
      this.tuck(false);
      this.tuckButton.focus({ preventScroll: true });
    });
    this.replyInput.addEventListener("input", () => this.host.onTyping());
    this.replyForm.addEventListener("submit", (event) => {
      event.preventDefault();
      void this.reply();
    });
    this.replyForm.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !event.isComposing) this.showReply(false);
    });
  }

  private fits(page: string): boolean {
    this.ruler.textContent = page;
    const lineHeight = Number.parseFloat(getComputedStyle(this.ruler).lineHeight);
    const lines = Math.min(MOST_LINES, Math.max(1, Math.floor((this.body.clientHeight + 1) / lineHeight)));
    return this.ruler.offsetHeight <= lineHeight * lines + 1;
  }

  private open(line: string): void {
    this.element.dataset.open = "";
    this.hideClosed();
    this.body.tabIndex = 0;
    this.announcer.replaceChildren(line);
  }

  private draw({ page, shown, full, pageNumber, pageCount }: DialogueFrame): void {
    this.said.textContent = page.slice(0, shown);
    this.unsaid.textContent = page.slice(shown);
    this.element.toggleAttribute("data-full", full);
    this.pageCount.textContent = pageCount > 1 ? `${pageNumber} / ${pageCount}` : "";
    if (this.signs.typing === !full) return;
    this.signs.typing = !full;
    this.showStatus();
  }

  private close(): void {
    const active = document.activeElement;
    const focusTarget = chooseFocusAfterClose({
      byKeyboard: this.closingByKeyboard,
      focusInBody: this.body.contains(active),
      tucked: this.element.hasAttribute("data-tucked"),
      editingText: isTextInput(active),
    });
    delete this.element.dataset.open;
    this.element.removeAttribute("data-full");
    this.body.tabIndex = -1;
    this.signs.typing = false;
    this.showStatus();
    if (focusTarget === "open") this.openButton.focus({ preventScroll: true });
    else if (focusTarget === "reply") this.replyButton.focus({ preventScroll: true });
    this.hideClosed();
  }

  private tuck(tucked: boolean, persist = true): void {
    this.element.toggleAttribute("data-tucked", tucked);
    if (persist) writeStored(TUCKED_KEY, tucked);
    if (tucked) {
      this.showReply(false);
      if (this.band.contains(document.activeElement)) this.openButton.focus({ preventScroll: true });
    }
    this.hideClosed();
  }

  private hideClosed(): void {
    setConcealed(this.body, !this.element.hasAttribute("data-open"));
    setConcealed(this.band, this.element.hasAttribute("data-tucked"));
  }

  private showReply(shown: boolean): void {
    const hadFocus = this.replyForm.contains(document.activeElement);
    this.replyForm.hidden = !shown;
    this.element.toggleAttribute("data-replying", shown);
    this.replyButton.setAttribute("aria-expanded", String(shown));
    if (shown) this.replyInput.focus();
    else if (hadFocus) this.replyButton.focus();
  }

  private async reply(): Promise<void> {
    if (!this.replyInput.value.trim() || this.sendButton.disabled) return;
    if (document.activeElement === this.sendButton) this.replyInput.focus();
    this.sendButton.disabled = true;
    try {
      if (await sendDraft(this.replyInput, (text) => this.host.send(text))) this.showReply(false);
      this.note("전송됨");
    } catch (error) {
      console.warn("inbox send failed", error);
      const failed = this.host.sendFailed ?? SEND_FAILED;
      this.note(failed.short, true);
      this.announcer.replaceChildren(failed.full);
    } finally {
      this.sendButton.disabled = false;
    }
  }

  private note(text: string, failed = false): void {
    clearTimeout(this.noteTimer);
    this.status.textContent = text;
    this.status.toggleAttribute("data-failed", failed);
    this.noteTimer = setTimeout(() => {
      this.noteTimer = undefined;
      this.showStatus();
    }, failed ? NOTE_MS * 2 : NOTE_MS);
  }

  private showStatus(): void {
    if (this.noteTimer !== undefined) return;
    this.status.removeAttribute("data-failed");
    const text = describeStatus(this.signs);
    if (this.status.textContent !== text) this.status.textContent = text;
  }
}
