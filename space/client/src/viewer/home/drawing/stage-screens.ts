// @ts-nocheck
import { createElement } from "../../desktop/dom";
import { ROUNDS_PER_GAME } from "./contract";
import type { CutScene } from "./game";
import { button, group, showText } from "./dom-parts";
import type { GameScore } from "./score";
import { KOREAN_TEXTS, type Texts } from "./texts";
import { titleLetteringImage } from "./title-lettering";
import { Wording } from "./wording";

export interface Speech {
  speaker: string;
  line: string | null;
}

class Bubble {
  readonly element: HTMLElement;
  private readonly speaker = createElement("b", { className: "drawing-speaker" });
  private readonly line = createElement("span", { className: "drawing-line" });

  constructor(tag: "p" | "span" = "p") {
    this.element = createElement(tag, { className: "drawing-bubble" });
    this.element.append(this.speaker, this.line);
    this.element.setAttribute("aria-live", "polite");
  }

  say({ speaker, line }: Speech): void {
    showText(this.speaker, speaker);
    showText(this.line, line ?? "");
    this.element.hidden = !line;
  }
}

export function recordParts({ hits, mood, finishedAt }: GameScore, texts: Texts = KOREAN_TEXTS): string[] {
  const date = new Intl.DateTimeFormat(texts.locale, { dateStyle: "medium" }).format(finishedAt);
  return [texts.best(`${hits}/${ROUNDS_PER_GAME}`), texts.moods[mood], date].filter((part) => part !== "");
}

export interface TitleState extends Speech {
  isLoading: boolean;
  problem: string | null;
  best: GameScore | null;
  unfinished: { finished: number; hits: number } | null;
  calls: { least: number; most: number };
  hasHistory: boolean;
  notice: string;
}

function lettering(wording: Wording): HTMLElement {
  const heading = wording.name(createElement("h1", { className: "drawing-lettering" }), ({ title }) => title);
  wording.keep(({ lettering, locale }) => {
    const fallback = createElement("span", { className: "drawing-lettering-text" });
    fallback.append(...lettering.map(({ size, text }) =>
      createElement("span", { className: "drawing-lettering-" + size, textContent: text }),
    ));
    const source = titleLetteringImage(locale);
    if (!source) {
      heading.replaceChildren(fallback);
      return;
    }
    const image = createElement("img", { className: "drawing-lettering-image", alt: "", hidden: true });
    image.addEventListener("load", () => { image.hidden = false; });
    image.addEventListener("error", () => { image.hidden = true; });
    heading.replaceChildren(image, fallback);
    image.src = source;
  });
  return heading;
}

export class TitleScreen {
  readonly element = createElement("div", { className: "drawing-title" });
  private readonly bubble = new Bubble();
  private readonly record = createElement("p", { className: "drawing-record" });
  private readonly start: HTMLButtonElement;
  private readonly resume: HTMLButtonElement;
  private readonly resumeNote = createElement("small");
  private readonly history: HTMLButtonElement;
  private readonly status = createElement("p", { className: "drawing-title-status" });
  private readonly note = createElement("p", { className: "drawing-note" });
  private shownRecord = "";

  constructor(actions: { start(): void; resume(): void; openHistory(): void }, private readonly wording = new Wording()) {
    this.start = wording.button(({ start }) => start, "drawing-main-button drawing-start", actions.start);
    this.resume = button("", "drawing-resume", actions.resume);
    this.resume.append(wording.text(createElement("span"), ({ resume }) => resume), this.resumeNote);
    this.history = wording.button(({ seeHistory }) => seeHistory, "secondary", actions.openHistory);
    this.status.setAttribute("role", "status");
    this.element.append(
      group("drawing-title-head", lettering(wording)),
      group("drawing-title-menu", this.bubble.element, this.record, this.status, this.start, this.resume, this.history, this.note),
    );
  }

  render(state: TitleState): void {
    const { isLoading, problem, best, unfinished, calls } = state;
    const { texts } = this.wording;
    this.bubble.say(state);
    this.start.disabled = isLoading;
    this.resume.hidden = unfinished === null;
    showText(this.resumeNote, unfinished ? texts.resumeNote(unfinished.finished, unfinished.hits) : "");
    this.history.hidden = !state.hasHistory;
    this.record.toggleAttribute("data-best", best !== null);
    this.renderRecord(isLoading || problem !== null ? [] : best ? recordParts(best, texts) : [texts.noBest]);
    showText(this.status, isLoading ? texts.preparing : problem !== null ? texts.historyUnread(texts.problem(problem)) : state.notice);
    showText(this.note, isLoading ? "" : (unfinished ? texts.callsForResume : texts.callsForGame)(calls.least, calls.most));
  }

  private renderRecord(parts: readonly string[]): void {
    const text = parts.join(" · ");
    this.record.hidden = text === "";
    if (text === this.shownRecord) return;
    this.shownRecord = text;
    this.record.replaceChildren(...parts.map((part, index) => createElement("span", { textContent: index < parts.length - 1 ? `${part} · ` : part })));
  }
}

export interface CutState extends Speech {
  scene: CutScene;
  note: string;
}

export class CutScreen {
  readonly element = createElement("button", { type: "button", className: "drawing-cut" });
  private readonly name = createElement("b", { className: "drawing-cut-name" });
  private readonly note = createElement("span", { className: "drawing-cut-note" });
  private readonly bubble = new Bubble("span");

  constructor(onSkip: () => void, private readonly wording = new Wording()) {
    const words = createElement("span", { className: "drawing-cut-words" });
    words.append(this.note, this.name, this.bubble.element, wording.text(createElement("small"), ({ skipCut }) => skipCut));
    this.element.append(words);
    this.element.addEventListener("click", onSkip);
    this.element.addEventListener("keydown", (event) => {
      if (event.repeat) event.preventDefault();
    });
  }

  render(state: CutState): void {
    showText(this.name, this.wording.texts.cuts[state.scene]);
    showText(this.note, state.note);
    this.bubble.say(state);
  }
}

export interface RestState extends Speech {
  hits: number;
  counted: number;
}

export class RestScreen {
  readonly element = createElement("div", { className: "drawing-rest" });
  private readonly score = createElement("p", { className: "drawing-rest-score" });
  private readonly bubble = new Bubble();

  constructor(actions: { goOn(): void; quit(): void }, private readonly wording = new Wording()) {
    this.element.append(
      wording.text(createElement("h3"), ({ restTitle }) => restTitle),
      this.score,
      this.bubble.element,
      group("drawing-row", wording.button(({ goOn }) => goOn, "drawing-main-button", actions.goOn), wording.button(({ quit }) => quit, "secondary", actions.quit)),
    );
  }

  render(state: RestState): void {
    const { hits, counted } = state;
    const { texts } = this.wording;
    showText(this.score, counted ? texts.scoreSoFar(counted, hits) : texts.noScoreYet);
    this.bubble.say(state);
  }
}
