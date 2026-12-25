// @ts-nocheck
import { createElement } from "../desktop/dom";
import { addNotice, clearNotices, markSeen, type Notice, type NoticeKind, type NoticeLog, parseNoticeLog, unseenCount } from "./notice-log";
import { isStorageHydrated, readStored, writeStored } from "./storage";
import { formatMoment } from "./time-format";

const STORAGE_KEY = "muse.home.notices";

const KIND_TEXT: Record<NoticeKind, string> = { line: "대사", offline: "끊김", online: "연결", voice: "음성", app: "앱" };

export class NoticeWindow {
  readonly element = createElement("div", { className: "notices" });
  private readonly list = createElement("ol", { className: "notice-list" });
  private readonly clearButton = createElement("button", { type: "button", className: "secondary", textContent: "모두 지우기" });
  private log = parseNoticeLog(readStored(STORAGE_KEY));

  constructor(
    private readonly isOpen: () => boolean,
    private readonly onUnseen: (count: number) => void,
  ) {
    this.clearButton.addEventListener("click", () => this.update(clearNotices(Date.now())));
    const footer = createElement("footer");
    footer.append(this.clearButton);
    this.element.append(this.list, footer);
    this.render();
  }

  reload(): void {
    this.log = parseNoticeLog(readStored(STORAGE_KEY));
    if (this.isOpen()) {
      const seen = markSeen(this.log, Date.now());
      if (seen !== this.log) {
        this.log = seen;
        writeStored(STORAGE_KEY, seen);
      }
    }
    this.render();
    this.reportUnseen();
  }

  add(notice: Notice): void {
    const log = addNotice(this.log, notice);
    this.update(this.isOpen() ? markSeen(log, Date.now()) : log);
  }

  markSeen(): void {
    this.update(markSeen(this.log, Date.now()));
  }

  reportUnseen(): void {
    this.onUnseen(isStorageHydrated() ? unseenCount(this.log) : 0);
  }

  private update(log: NoticeLog): void {
    if (log === this.log) return;
    this.log = log;
    writeStored(STORAGE_KEY, log);
    this.render();
    this.reportUnseen();
  }

  private render(): void {
    const { notices } = this.log;
    this.clearButton.hidden = notices.length === 0;
    if (notices.length === 0) {
      this.list.replaceChildren(createElement("li", { className: "empty", textContent: "받은 알림이 없습니다." }));
      return;
    }
    this.list.replaceChildren(
      ...[...notices].reverse().map(({ kind, text, at }) => {
        const item = createElement("li");
        const tag = createElement("b", { textContent: KIND_TEXT[kind] });
        tag.dataset.kind = kind;
        item.append(tag, createElement("p", { textContent: text }), createElement("time", { textContent: formatMoment(at) }));
        return item;
      }),
    );
  }
}
