// @ts-nocheck
import { createElement } from "../../desktop/dom";
import type { ExpressionName } from "../../expressions";
import { icon } from "../icons";
import { Bust, type BustSource } from "./bust";
import { ROUNDS_PER_GAME, type DrawingHost, type RoomDrawing, type UsageMark } from "./contract";
import { countHits, DrawingGame, type KeptRound } from "./game";
import type { MuseCall } from "./muse-call";
import type { MuseTurn } from "./muse-turn";
import type { MyTurn } from "./my-turn";
import { LEVEL_NAMES } from "./my-words";
import { paintMusePicture } from "./paint";
import { PEN_COLORS, PEN_WIDTHS } from "./sketch";
import { SketchPad } from "./sketch-pad";
import { Talk } from "./talk";
import { TestPanel } from "./test-panel";
import "./drawing.css";

export interface DrawingPanelOptions {
  port: RoomDrawing;
  bust(): BustSource;
  speaker(): string;
  usage(): UsageMark | null;
  isPhone(): boolean;
  onExit(): void;
  now?(): number;
  sleep?(ms: number): Promise<void>;
  random?(): number;
}

type View = "loading" | "start" | "choose" | "draw" | "wait" | "writing" | "prepare" | "answer" | "turn-end" | "result" | "test";

const TICK_MS = 80;
const PAUSE_MS = 9_000;
const SAYING_MS = 3_400;
const CARD_SIDE = 360;
const SHORT_HEIGHT = 480;
const TRIES_SHOWN = 4;

const OUTCOME_NAMES = { hit: "맞힘", miss: "못 맞힘", void: "빼고 셈" } as const;

const secondsUp = (ms: number): number => Math.ceil(ms / 1000);

function setText(element: HTMLElement, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}

function button(textContent: string, className: string, onPress: () => void): HTMLButtonElement {
  const element = createElement("button", { type: "button", className, textContent });
  element.addEventListener("click", onPress);
  return element;
}

function group(className: string, ...children: HTMLElement[]): HTMLDivElement {
  const element = createElement("div", { className });
  element.append(...children);
  return element;
}

export class DrawingPanel {
  readonly element = createElement("div", { className: "drawing" });
  private readonly bust: Bust;
  private readonly talk: Talk;
  private readonly game: DrawingGame;
  private readonly pad: SketchPad;
  private readonly tests: TestPanel;
  private readonly resized = new ResizeObserver(() => this.layOut());

  private readonly place = createElement("b", { className: "drawing-place" });
  private readonly topic = createElement("span", { className: "drawing-topic" });
  private readonly time = createElement("time", { className: "drawing-time" });
  private readonly quiet = button("말수 줄이기", "drawing-chip", () => this.toggleQuiet());
  private readonly testButton = button("연결 시험", "drawing-chip", () => this.openTests());

  private readonly museCanvas = createElement("canvas", { className: "drawing-paper", ariaLabel: "뮤즈의 그림" });
  private readonly veil = createElement("p", { className: "drawing-veil" });
  private readonly sheet = createElement("div", { className: "drawing-sheet" });
  private readonly board = createElement("div", { className: "drawing-board" });
  private readonly body = createElement("div", { className: "drawing-body" });
  private readonly cards = createElement("div", { className: "drawing-cards" });
  private readonly speaker = createElement("b", { className: "drawing-speaker" });
  private readonly line = createElement("p", { className: "drawing-line" });
  private readonly talkBox = createElement("button", { type: "button", className: "drawing-talk" });

  private readonly guess = createElement("p", { className: "drawing-guess" });
  private readonly status = createElement("p", { className: "drawing-status" });
  private readonly detail = createElement("p", { className: "drawing-note" });
  private readonly colors = group("drawing-colors");
  private readonly widths = group("drawing-widths");
  private readonly eraser = button("지우개", "drawing-tool", () => this.pickEraser());
  private readonly undo = button("되돌리기", "drawing-tool", () => this.pad.undo());
  private readonly wipe = button("전체 지우기", "drawing-tool", () => this.pad.clear());
  private readonly finish = button("다 그렸어요", "drawing-main-button", () => this.game.myTurn?.finishDrawing());
  private readonly tools = group("drawing-tools", this.colors, this.eraser, this.widths, this.undo, this.wipe);
  private readonly words = group("drawing-words");
  private readonly answer = createElement("form", { className: "drawing-answer" });
  private readonly input = createElement("input", { type: "text", maxLength: 40, autocomplete: "off", enterKeyHint: "send", placeholder: "무엇일까요?", ariaLabel: "답 적기" });
  private readonly tries = createElement("p", { className: "drawing-tries" });
  private readonly startGame = button("시작하기", "drawing-main-button", () => this.game.start());
  private readonly resume = button("이어서 하기", "drawing-main-button", () => this.game.resume());
  private readonly erased = button("지웠어요", "drawing-main-button", () => this.game.myTurn?.endErasing());
  private readonly notWriting = button("글자가 아니에요", "secondary", () => this.game.myTurn?.denyWriting());
  private readonly again = button("다시 묻기", "secondary", () => this.stuckTurn()?.askAgain());
  private readonly skip = button("건너뛰기", "secondary", () => this.stuckTurn()?.skip());
  private readonly approve = button("이 답도 맞아요", "secondary", () => this.game.approve());
  private readonly saveAgain = button("다시 저장", "secondary", () => this.game.retrySave());
  private readonly next = button("다음 차례", "drawing-main-button", () => this.game.next());
  private readonly replay = button("다시 하기", "drawing-main-button", () => this.game.start());

  private view: View = "loading";
  private timer: number | undefined;
  private testing = false;
  private paintedShare = -1;
  private paintedTurn: MuseTurn | null = null;
  private paintedRoundId: string | undefined;
  private offered: MyTurn | null = null;
  private lastSketchAt = 0;
  private saying = 0;
  private sayingAt = 0;
  private said: readonly unknown[] | null = null;
  private cardsOf: readonly KeptRound[] | null = null;

  constructor(private readonly options: DrawingPanelOptions) {
    const host: DrawingHost = {
      now: options.now ?? (() => Date.now()),
      sleep: options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
      random: options.random ?? Math.random,
      usage: options.usage,
    };
    this.bust = new Bust(options.bust);
    this.talk = new Talk({ now: host.now, random: host.random, show: ({ expression, text }) => this.speak(expression, text) });
    this.pad = new SketchPad({
      onTouchStroke: (active) => {
        this.body.style.gridTemplateRows = active ? getComputedStyle(this.body).gridTemplateRows : "";
      },
      onFirstStroke: () => this.talk.chat("first-stroke"),
      onColorChange: () => this.talk.chat("color-change"),
      onMuchErased: () => this.talk.chat("much-erased"),
      onSketch: () => {
        this.lastSketchAt = host.now();
        this.renderTools();
      },
    });
    this.game = new DrawingGame(options.port, {
      ...host,
      hasInk: () => this.pad.hasInk,
      takePicture: () => this.pad.picture(),
      clearPaper: () => this.pad.reset(),
      onChange: () => this.render(),
    }, this.talk);
    this.tests = new TestPanel(options.port, host, () => this.closeTests());
    this.host = host;
    this.build();
    this.render();
  }

  private readonly host: DrawingHost;

  open(): void {
    window.clearInterval(this.timer);
    this.timer = window.setInterval(() => this.tick(), TICK_MS);
    this.resized.observe(this.element);
    this.resized.observe(this.board);
    void this.bust.show("smile");
    setText(this.line, "같이 그려 볼까요? 저도 한 장 그릴게요.");
    void this.game.open();
  }

  close(): void {
    window.clearInterval(this.timer);
    this.timer = undefined;
    this.resized.disconnect();
    this.tests.stop();
    this.testing = false;
    this.input.blur();
    this.game.close();
    this.pad.reset();
    this.render();
  }

  dispose(): void {
    this.close();
    this.pad.dispose();
  }

  private build(): void {
    const back = createElement("button", { type: "button", className: "drawing-back chat-back", innerHTML: icon("back"), ariaLabel: "홈으로" });
    back.addEventListener("click", () => this.options.onExit());
    this.quiet.setAttribute("aria-pressed", "false");
    const bar = createElement("header", { className: "drawing-bar" });
    bar.append(back, this.place, this.topic, this.time, this.quiet, this.testButton);

    this.sheet.append(this.pad.canvas, this.museCanvas, this.veil);
    this.board.append(this.sheet);
    this.talkBox.append(this.speaker, this.line);
    this.line.setAttribute("aria-live", "polite");
    this.talkBox.addEventListener("click", () => this.nextSaying());
    this.status.setAttribute("role", "status");

    for (const { name, color } of PEN_COLORS) {
      const dot = button("", "drawing-color", () => this.pickColor(color));
      dot.ariaLabel = `${name} 펜`;
      dot.dataset.color = color;
      dot.style.setProperty("--pen", color);
      this.colors.append(dot);
    }
    for (const { name, width } of PEN_WIDTHS) {
      const dot = button("", "drawing-width", () => this.pickWidth(width));
      dot.ariaLabel = `굵기 ${name}`;
      dot.dataset.width = String(width);
      dot.style.setProperty("--pen-width", `${3 + width * 2}px`);
      this.widths.append(dot);
    }
    const send = createElement("button", { type: "submit", textContent: "확인" });
    this.answer.append(this.input, send);
    this.answer.addEventListener("submit", (event) => {
      event.preventDefault();
      const text = this.input.value;
      this.input.value = "";
      void this.game.museTurn?.guess(text);
    });

    const buttons = group("drawing-row drawing-buttons", this.startGame, this.resume, this.finish, this.erased, this.notWriting, this.again, this.skip, this.approve, this.saveAgain, this.next, this.replay);
    const deck = group("drawing-deck", group("drawing-info", this.guess, this.status, this.detail), this.words, this.tools, this.tries, this.answer, buttons);
    const muse = group("drawing-muse", this.bust.element, this.talkBox);
    this.body.append(this.board, this.cards, muse, deck);
    this.element.append(bar, this.body, this.tests.element);
  }

  private get currentView(): View {
    if (this.testing) return "test";
    const { game } = this;
    if (game.phase === "closed" || game.phase === "loading") return "loading";
    if (game.phase === "start" || game.phase === "turn-end" || game.phase === "result") return game.phase;
    const mine = game.myTurn;
    if (mine) return mine.phase === "done" ? "turn-end" : mine.phase;
    return game.museTurn?.phase === "prepare" ? "prepare" : "answer";
  }

  private tick(): void {
    this.game.tick();
    const mine = this.game.myTurn;
    if (mine?.phase === "draw" && this.host.now() - this.lastSketchAt > PAUSE_MS) {
      this.lastSketchAt = this.host.now();
      this.talk.chat("my-pause");
    }
    if (this.game.phase === "result" && this.saying < this.game.sayings.length - 1 && this.host.now() - this.sayingAt >= SAYING_MS) this.nextSaying();
    this.renderTime();
    this.renderStatus();
    this.paintMuse();
  }

  private render(): void {
    const view = this.currentView;
    const before = this.view;
    this.view = view;
    this.element.dataset.view = view;
    const { game } = this;
    const mine = game.myTurn;
    const isTurn = game.phase === "turn" || game.phase === "turn-end";
    setText(this.speaker, this.options.speaker());
    setText(this.place, isTurn ? `${game.position} / ${ROUNDS_PER_GAME} · ${mine ? "내 차례" : "뮤즈 차례"}` : "뮤즈의 화실");
    setText(this.topic, mine?.word && view !== "choose" ? `제시어: ${mine.word.word}` : "");
    this.testButton.hidden = !["start", "result", "turn-end"].includes(view);
    this.board.hidden = view === "result" || view === "test";
    this.cards.hidden = view !== "result";
    this.tests.element.hidden = view !== "test";
    this.pad.canvas.hidden = game.museTurn !== null;
    this.museCanvas.hidden = game.museTurn === null;
    this.pad.setOpen(mine?.canDraw ?? false);
    this.tools.hidden = !["draw", "wait", "writing"].includes(view);
    this.tools.inert = !mine?.canDraw;
    this.finish.hidden = view !== "draw";
    this.answer.hidden = view !== "answer";
    this.renderWords(mine);
    this.renderGuess(mine);
    this.renderButtons(view);
    this.renderTools();
    this.renderCards();
    this.renderSayings();
    this.renderTime();
    this.renderStatus();
    this.paintMuse();
    if (view !== before) this.layOut();
    if (view === "choose" && before !== "choose") this.lastSketchAt = this.host.now();
    if (view === "draw" && before === "choose") this.lastSketchAt = this.host.now();
    if (view === "answer" && before !== "answer") {
      this.input.value = "";
      if (!this.options.isPhone()) this.input.focus({ preventScroll: true });
    }
    if (view !== "answer" && before === "answer") this.input.blur();
  }

  private renderWords(turn: MyTurn | null): void {
    this.words.hidden = turn?.phase !== "choose";
    if (turn === this.offered) return;
    this.offered = turn;
    this.words.replaceChildren(
      ...(turn?.options ?? []).map((word) => {
        const choice = button("", "drawing-word", () => turn!.choose(word));
        choice.append(createElement("b", { textContent: word.word }), createElement("span", { textContent: LEVEL_NAMES[word.level] }));
        return choice;
      }),
    );
  }

  private renderGuess(turn: MyTurn | null): void {
    const last = turn?.guesses.at(-1);
    this.guess.hidden = !last;
    if (!last) return;
    const verdict = turn!.phase === "writing" ? "글자를 봤어요" : last.correct || last.accepted ? "맞았어요" : "아니에요";
    setText(this.guess, `뮤즈의 답: ${last.text} · ${verdict}`);
  }

  private renderButtons(view: View): void {
    const { game } = this;
    const mine = game.myTurn;
    const isOver = view === "turn-end";
    this.startGame.hidden = view !== "start";
    this.startGame.textContent = game.unfinished.length ? "새로 시작하기" : "시작하기";
    this.startGame.className = game.unfinished.length ? "secondary" : "drawing-main-button";
    this.resume.hidden = view !== "start" || game.unfinished.length === 0;
    this.erased.hidden = view !== "writing" || !mine?.canDraw;
    this.notWriting.hidden = view !== "writing";
    this.approve.hidden = mine?.approvable == null || (isOver && (game.saving || game.saveProblem !== null));
    this.saveAgain.hidden = !isOver || game.saveProblem === null;
    this.next.hidden = !isOver || game.saving || game.saveProblem !== null;
    this.next.textContent = game.kept.length < ROUNDS_PER_GAME ? "다음 차례" : "결과 보기";
    this.replay.hidden = view !== "result";
  }

  private renderTools(): void {
    const { pen } = this.pad;
    for (const dot of this.colors.querySelectorAll<HTMLElement>("button")) dot.setAttribute("aria-pressed", String(!pen.erasing && dot.dataset.color === pen.color));
    for (const dot of this.widths.querySelectorAll<HTMLElement>("button")) dot.setAttribute("aria-pressed", String(dot.dataset.width === String(pen.width)));
    this.eraser.setAttribute("aria-pressed", String(pen.erasing));
    this.undo.disabled = !this.pad.canUndo;
    this.wipe.disabled = this.finish.disabled = !this.pad.hasInk;
  }

  private renderTime(): void {
    const { game } = this;
    const mine = game.myTurn;
    const muse = game.museTurn;
    let text = "";
    if (game.phase === "turn") {
      if (mine?.phase === "choose") text = `${secondsUp(mine.chooseLeftMs)}초`;
      else if (mine?.phase === "writing") text = `${secondsUp(mine.eraseLeftMs)}초`;
      else if (mine) text = `${secondsUp(mine.leftMs)}초`;
      else if (muse && muse.phase !== "prepare") text = `${secondsUp(muse.leftMs)}초`;
    }
    setText(this.time, text);
    const left = mine?.leftMs ?? muse?.leftMs ?? 0;
    this.time.toggleAttribute("data-hurry", text !== "" && left <= 10_000 && (mine?.phase === "draw" || muse?.phase === "draw"));
    this.time.toggleAttribute("data-paused", mine?.phase === "wait");
  }

  private stuckTurn(): MyTurn | MuseTurn | null {
    return this.game.turn;
  }

  private get waitingCall(): MuseCall | null {
    const { myTurn, museTurn } = this.game;
    if (myTurn) return myTurn.phase === "writing" || myTurn.phase === "done" ? null : myTurn.pending;
    return museTurn?.phase === "prepare" ? museTurn.call : null;
  }

  private renderStatus(): void {
    const { game, view } = this;
    const call = this.waitingCall;
    const isStuck = game.phase === "turn" && call !== null && call.stuck;
    this.again.hidden = !isStuck;
    this.skip.hidden = !isStuck || view === "draw";
    const { status, detail } = this.statusText(view, call);
    setText(this.status, status);
    setText(this.detail, detail);
    this.status.hidden = status === "";
    this.detail.hidden = detail === "";
    const veil = view === "wait" ? "그림을 보고 있어요" : view === "prepare" ? "뮤즈가 붓을 들고 있어요" : view === "choose" ? "그릴 것을 골라 주세요" : view === "start" ? "뮤즈의 화실" : "";
    setText(this.veil, veil);
    this.veil.hidden = veil === "";
    const muse = game.museTurn;
    const wrong = muse?.phase === "draw" ? muse.guesses.filter(({ correct }) => !correct).slice(-TRIES_SHOWN).map(({ text }) => text) : [];
    setText(this.tries, wrong.length ? `적은 답: ${wrong.join(", ")}` : "");
    this.tries.hidden = wrong.length === 0;
  }

  private statusText(view: View, call: MuseCall | null): { status: string; detail: string } {
    const { game } = this;
    const waited = call ? `${Math.floor(call.waitedMs / 1000)}초째` : "";
    if (call?.state === "failed") return { status: "뮤즈가 답하지 못했어요.", detail: call.problem ?? "" };
    if (view === "loading") return { status: "준비하고 있어요.", detail: "" };
    if (view === "start") return this.startText();
    if (view === "choose") return { status: "둘 중 하나를 골라 주세요. 안 고르시면 방이 골라요.", detail: "" };
    if (view === "writing") {
      const canErase = game.myTurn?.canDraw ?? false;
      return { status: canErase ? "그림에 글자가 있는 것 같대요. 지우고 이어서 그려 주세요." : "그림에 글자가 있는 것 같대요.", detail: canErase ? "시계는 멈춰 있어요." : "글자가 아니면 아래를 눌러 주세요. 그대로 두면 못 맞힘으로 세요." };
    }
    if (view === "draw") {
      if (call) return { status: `뮤즈가 첫 그림을 보고 있어요 · ${waited}`, detail: "계속 그리셔도 돼요." };
      return { status: "", detail: game.myTurn?.calls.length ? "더 그리면 시간이 끝날 때 한 번 더 보여 줘요." : "30초가 되면 뮤즈가 한 번 봐요." };
    }
    if (view === "wait") {
      const seen = call?.task?.openedAt != null ? "그림을 열어 봤어요. 답을 고르고 있어요." : "시계는 멈춰 있어요.";
      return { status: `뮤즈의 답을 기다려요 · ${waited}`, detail: call?.late ? "답이 늦어지고 있어요. 다시 묻거나 건너뛸 수 있어요." : seen };
    }
    if (view === "prepare") return { status: `뮤즈가 그림을 준비하고 있어요 · ${waited}`, detail: call?.late ? "답이 늦어지고 있어요. 다시 묻거나 건너뛸 수 있어요." : "" };
    if (view === "answer") return this.answerText();
    if (view === "turn-end") return this.verdictText();
    if (view === "result") {
      const { hits, counted } = countHits(game.kept.map(({ round }) => round));
      return { status: `${counted}번 중 ${hits}번 맞힘`, detail: counted < game.kept.length ? `답이 오지 않은 ${game.kept.length - counted}번은 빼고 셌어요.` : "" };
    }
    return { status: "", detail: "" };
  }

  private startText(): { status: string; detail: string } {
    const { game } = this;
    const [first] = game.unfinished;
    const calls = "한 판에 뮤즈를 2~3번 불러요.";
    if (game.loadProblem !== null) return { status: "지난 기록을 읽지 못했어요. 그래도 시작할 수 있어요.", detail: game.loadProblem };
    if (first) return { status: `${first.round.position}번째 차례까지 해 두셨어요(${OUTCOME_NAMES[first.round.outcome]}).`, detail: calls };
    return { status: "내가 한 번 그리고, 뮤즈가 한 번 그려요. 서로 무엇을 그렸는지 맞혀요.", detail: calls };
  }

  private answerText(): { status: string; detail: string } {
    const turn = this.game.museTurn!;
    if (turn.phase === "judge") return { status: "마지막 답을 확인하고 있어요.", detail: "" };
    return { status: turn.letters === null ? "" : `힌트: ${turn.letters}글자`, detail: turn.notice ?? "" };
  }

  private verdictText(): { status: string; detail: string } {
    const { game } = this;
    if (game.saveProblem !== null) return { status: "이 차례를 저장하지 못했어요.", detail: game.saveProblem };
    const mine = game.myTurn;
    const round = game.savedTurn?.round;
    if (!mine && !round) return { status: "정답을 확인하고 있어요.", detail: "" };
    const outcome = mine?.outcome ?? round?.outcome ?? "void";
    const word = mine?.word?.word ?? round?.word ?? "";
    return { status: `${OUTCOME_NAMES[outcome]}${word ? ` · 정답: ${word}` : ""}`, detail: game.saving ? "저장하고 있어요." : "" };
  }

  private renderCards(): void {
    if (this.view !== "result") {
      this.cardsOf = null;
      return;
    }
    if (this.cardsOf === this.game.kept) return;
    this.cardsOf = this.game.kept;
    this.cards.replaceChildren(
      ...this.game.kept.map(({ round, picture }) => {
        const figure = createElement("figure", { className: "drawing-card" });
        figure.dataset.outcome = round.outcome;
        if (picture.data && picture.mime) {
          figure.append(createElement("img", { src: `data:${picture.mime};base64,${picture.data}`, alt: `${round.word} 그림` }));
        } else {
          const canvas = createElement("canvas", { width: CARD_SIDE, height: CARD_SIDE });
          paintMusePicture(canvas, picture.strokes);
          figure.append(canvas);
        }
        const caption = createElement("figcaption");
        caption.append(
          createElement("b", { textContent: round.word || "그림 없음" }),
          createElement("span", { textContent: `${round.drawer === "user" ? "내 그림" : "뮤즈 그림"} · ${OUTCOME_NAMES[round.outcome]}` }),
        );
        figure.append(caption);
        return figure;
      }),
    );
  }

  private renderSayings(): void {
    const { sayings } = this.game;
    if (this.view !== "result" || sayings === this.said) return;
    this.said = sayings;
    this.saying = -1;
    this.nextSaying();
  }

  private nextSaying(): void {
    if (this.view !== "result") return;
    const saying = this.game.sayings[this.saying + 1];
    this.talkBox.toggleAttribute("data-more", this.saying + 2 < this.game.sayings.length);
    if (!saying) return;
    this.saying += 1;
    this.sayingAt = this.host.now();
    this.speak(saying.expression, saying.text);
  }

  private speak(expression: ExpressionName, text: string | null): void {
    void this.bust.show(expression);
    if (text === null || text === this.line.textContent) return;
    this.line.textContent = text;
    this.line.getAnimations?.().forEach((animation) => animation.cancel());
    this.line.animate?.([{ opacity: 0.2 }, { opacity: 1 }], { duration: 260, easing: "ease-out" });
  }

  private paintMuse(): void {
    const turn = this.game.museTurn;
    if (!turn) {
      this.paintedTurn = null;
      return;
    }
    const saved = this.game.savedTurn;
    const roundId = saved?.round.id;
    const share = saved ? 1 : turn.picture ? turn.shown : 0;
    if (turn === this.paintedTurn && share === this.paintedShare && roundId === this.paintedRoundId) return;
    this.paintedTurn = turn;
    this.paintedShare = share;
    this.paintedRoundId = roundId;
    paintMusePicture(this.museCanvas, saved?.picture.strokes ?? turn.picture?.strokes ?? [], share);
  }

  private layOut(): void {
    const { clientWidth, clientHeight } = this.element;
    this.element.toggleAttribute("data-short", clientHeight > 0 && clientHeight < SHORT_HEIGHT);
    this.element.toggleAttribute("data-narrow", clientWidth > 0 && clientWidth < 640);
    const side = Math.floor(Math.min(this.board.clientWidth, this.board.clientHeight));
    if (side <= 0) return;
    this.sheet.style.width = this.sheet.style.height = `${side}px`;
    const pixels = Math.round(side * Math.min(3, window.devicePixelRatio || 1));
    this.pad.resize(pixels);
    if (this.museCanvas.width === pixels) return;
    this.museCanvas.width = this.museCanvas.height = pixels;
    this.paintedShare = -1;
    this.paintMuse();
  }

  private pickColor(color: string): void {
    Object.assign(this.pad.pen, { color, erasing: false });
    this.renderTools();
  }

  private pickWidth(width: number): void {
    this.pad.pen.width = width;
    this.renderTools();
  }

  private pickEraser(): void {
    this.pad.pen.erasing = !this.pad.pen.erasing;
    this.renderTools();
  }

  private toggleQuiet(): void {
    this.talk.quiet = !this.talk.quiet;
    this.quiet.setAttribute("aria-pressed", String(this.talk.quiet));
  }

  private openTests(): void {
    this.testing = true;
    this.tests.open(this.game.history);
    this.render();
  }

  private closeTests(): void {
    this.tests.stop();
    this.testing = false;
    this.render();
  }
}
