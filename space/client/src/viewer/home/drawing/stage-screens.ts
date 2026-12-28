// @ts-nocheck
import { createElement } from "../../desktop/dom";
import { ROUNDS_PER_GAME } from "./contract";
import type { CutScene } from "./game";
import { button, group, showText } from "./dom-parts";
import { MOOD_NAMES, type GameScore } from "./score";
import { DRAWING_GAME_TITLE } from "./title";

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

const dateText = (at: number): string => new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium" }).format(at);

export function recordParts({ hits, mood, finishedAt }: GameScore): string[] {
  return [`최고 기록 ${hits}/${ROUNDS_PER_GAME}`, MOOD_NAMES[mood], dateText(finishedAt)].filter((part) => part !== "");
}

export interface TitleState extends Speech {
  isLoading: boolean;
  problem: string | null;
  best: GameScore | null;
  unfinished: { finished: number; hits: number } | null;
  calls: { least: number; most: number };
  hasHistory: boolean;
}

function lettering(): HTMLElement {
  const heading = createElement("h3", { className: "drawing-lettering", ariaLabel: DRAWING_GAME_TITLE });
  const small = createElement("span", { className: "drawing-lettering-small", textContent: "뮤즈와" });
  const large = createElement("span", { className: "drawing-lettering-large", textContent: "스케치 퀴즈" });
  for (const part of [small, large]) part.setAttribute("aria-hidden", "true");
  heading.append(small, large);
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

  constructor(actions: { start(): void; resume(): void; openHistory(): void }) {
    this.start = button("게임 시작", "drawing-main-button drawing-start", actions.start);
    this.resume = button("", "drawing-resume", actions.resume);
    this.resume.append(createElement("span", { textContent: "이어서 하기" }), this.resumeNote);
    this.history = button("지난 그림 보기", "secondary", actions.openHistory);
    this.status.setAttribute("role", "status");
    this.element.append(
      group("drawing-title-head", lettering(), createElement("p", { className: "drawing-tagline", textContent: "다섯 번씩 번갈아 그리고, 서로 무엇을 그렸는지 맞혀요." })),
      group("drawing-title-menu", this.bubble.element, this.record, this.status, this.start, this.resume, this.history, this.note),
    );
  }

  render(state: TitleState): void {
    const { isLoading, problem, best, unfinished, calls } = state;
    this.bubble.say(state);
    this.start.disabled = isLoading;
    this.resume.hidden = unfinished === null;
    showText(this.resumeNote, unfinished ? `${unfinished.finished}번째 차례까지 ${unfinished.hits}번 맞힘` : "");
    this.history.hidden = !state.hasHistory;
    this.record.toggleAttribute("data-best", best !== null);
    this.renderRecord(isLoading || problem !== null ? [] : best ? recordParts(best) : ["열 번을 다 채우면 최고 기록이 남아요."]);
    showText(this.status, isLoading ? "준비하고 있어요." : problem !== null ? `지난 기록을 읽지 못했어요. 그래도 시작할 수 있어요. ${problem}` : "");
    showText(this.note, isLoading ? "" : `${unfinished ? "이어서 하면 뮤즈를" : "한 판에 뮤즈를"} ${calls.least}~${calls.most}번 불러요. 자동으로 다시 묻는 횟수도 포함해요.`);
  }

  private renderRecord(parts: readonly string[]): void {
    const text = parts.join(" · ");
    this.record.hidden = text === "";
    if (text === this.shownRecord) return;
    this.shownRecord = text;
    this.record.replaceChildren(...parts.map((part, index) => createElement("span", { textContent: index < parts.length - 1 ? `${part} · ` : part })));
  }
}

const CUT_NAMES: Readonly<Record<CutScene, string>> = {
  "my-turn": "내 차례",
  "muse-turn": "뮤즈 차례",
  hit: "정답!",
  miss: "아쉬워요",
  "new-record": "신기록!",
};

export interface CutState extends Speech {
  scene: CutScene;
  note: string;
}

export class CutScreen {
  readonly element = createElement("button", { type: "button", className: "drawing-cut" });
  private readonly name = createElement("b", { className: "drawing-cut-name" });
  private readonly note = createElement("span", { className: "drawing-cut-note" });
  private readonly bubble = new Bubble("span");

  constructor(onSkip: () => void) {
    const words = createElement("span", { className: "drawing-cut-words" });
    words.append(this.note, this.name, this.bubble.element, createElement("small", { textContent: "누르면 바로 넘어가요" }));
    this.element.append(words);
    this.element.addEventListener("click", onSkip);
    this.element.addEventListener("keydown", (event) => {
      if (event.repeat) event.preventDefault();
    });
  }

  render(state: CutState): void {
    showText(this.name, CUT_NAMES[state.scene]);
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

  constructor(actions: { goOn(): void; quit(): void }) {
    this.element.append(
      createElement("h3", { textContent: "잠깐 쉬어 가요" }),
      this.score,
      this.bubble.element,
      group("drawing-row", button("계속하기", "drawing-main-button", actions.goOn), button("그만두기", "secondary", actions.quit)),
    );
  }

  render(state: RestState): void {
    const { hits, counted } = state;
    showText(this.score, counted ? `지금까지 ${counted}번 중 ${hits}번 맞혔어요.` : "지금까지 점수에 들어간 차례가 없어요.");
    this.bubble.say(state);
  }
}
