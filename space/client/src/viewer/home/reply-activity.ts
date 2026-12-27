// @ts-nocheck
import { createElement } from "../desktop/dom";

export interface ReplyTiming {
  now(): number;
  lateAfterMs: number;
  giveUpAfterMs: number;
}

export interface ReplyActivity {
  startedAt: number;
  quietSince: number;
}

export interface ReplyDisplay {
  label: string;
  elapsed: string;
}

export function describeReply({ startedAt, quietSince }: ReplyActivity, { now, lateAfterMs, giveUpAfterMs }: ReplyTiming): ReplyDisplay | null {
  const time = now();
  if (time - quietSince >= giveUpAfterMs) return null;
  const seconds = Math.floor((time - startedAt) / 1000);
  return {
    label: time - quietSince >= lateAfterMs ? "답이 늦어지고 있어요" : "답을 쓰고 있어요",
    elapsed: seconds < 10 ? "" : seconds < 60 ? `${seconds}초` : `${Math.floor(seconds / 60)}분 ${seconds % 60}초`,
  };
}

export function replyDots(): HTMLElement {
  const dots = createElement("span", { className: "reply-dots", ariaHidden: "true" });
  dots.append(createElement("i"), createElement("i"), createElement("i"));
  return dots;
}

export class ReplyIndicator {
  readonly element = createElement("span", { className: "reply-indicator", hidden: true });
  private readonly label = createElement("span");
  private readonly elapsed = createElement("small", { className: "reply-elapsed", ariaHidden: "true" });

  constructor() {
    this.element.append(replyDots(), this.label, this.elapsed);
  }

  show(display: ReplyDisplay | null): void {
    this.element.hidden = display === null;
    const label = display?.label ?? "";
    const elapsed = display?.elapsed ?? "";
    if (this.label.textContent !== label) this.label.textContent = label;
    if (this.elapsed.textContent !== elapsed) this.elapsed.textContent = elapsed;
    this.elapsed.hidden = !elapsed;
  }
}
