// @ts-nocheck
import { createElement } from "../../desktop/dom";
import type { ExpressionName } from "../../expressions";
import { icon } from "../icons";
import { Bust, type BustSource } from "./bust";
import { ROUNDS_PER_GAME, type DrawingHost, type DrawingRound, type RoomDrawing, type UsageMark } from "./contract";
import { callsAhead, countHits, DrawingGame, MOOD_NAMES, type Cut, type CutScene, type KeptRound } from "./game";
import type { MuseCall } from "./muse-call";
import type { MuseTurn } from "./muse-turn";
import type { MyTurn } from "./my-turn";
import { HINT_NAMES, LEVEL_NAMES, type WordHint } from "./my-words";
import { materialForTurn, museVoidsBefore, type MuseMaterial } from "./muse-material";
import { finishMusePicture, paintMusePicture, prepareMusePicture } from "./muse-paint";
import { PEN_COLORS, PEN_WIDTHS } from "./sketch";
import { button, group, setText } from "./dom-parts";
import { PictureShelf, SceneArt, sceneMotionPreference } from "./scene-art";
import type { SceneFiles, SceneName } from "./scenes";
import { SketchPad } from "./sketch-pad";
import { Stage } from "./stage";
import { CutScreen, RestScreen, TitleScreen } from "./stage-screens";
import { Talk } from "./talk";
import { TestPanel } from "./test-panel";
import { DRAWING_GAME_TITLE } from "./title";
import "./drawing.css";
import "./stage.css";

export interface DrawingPanelOptions {
  port: RoomDrawing;
  bust(): BustSource;
  scenes?(): SceneFiles | null;
  speaker(): string;
  usage(): UsageMark | null;
  isPhone(): boolean;
  onExit(): void;
  now?(): number;
  sleep?(ms: number): Promise<void>;
  random?(): number;
}

type View = "loading" | "start" | "cut" | "choose" | "draw" | "wait" | "writing" | "prepare" | "answer" | "turn-end" | "rest" | "result" | "history" | "test";

const TICK_MS = 50;
const PAUSE_MS = 9_000;
const SAYING_MS = 3_400;
const CARD_SIDE = 360;
const CLOSE_UP_SIDE = 900;
const SHORT_HEIGHT = 480;
const TRIES_SHOWN = 4;
const GREETING = "같이 그려 볼까요? 번갈아 그리고 맞혀요.";
const CUT_MS: Readonly<Record<CutScene, number>> = { "my-turn": 1_400, "muse-turn": 1_400, hit: 1_700, miss: 1_700, "new-record": 4_800 };
const TURN_SCENES: readonly CutScene[] = ["my-turn", "muse-turn", "hit", "miss"];
const STAGED: ReadonlySet<View> = new Set(["loading", "start", "cut", "rest"]);
const STANDING_NAMES = { first: "첫 기록", "new-record": "신기록", "below-best": "" } as const;

const OUTCOME_NAMES = { hit: "맞힘", miss: "못 맞힘", void: "빼고 셈" } as const;

const secondsUp = (ms: number): number => Math.ceil(ms / 1000);

const isDrawnByUser = ({ picture }: KeptRound): boolean => picture.data !== null && picture.mime !== null;

function pictureElement(kept: KeptRound, side: number, material?: MuseMaterial): HTMLElement {
  const { round, picture } = kept;
  const alt = round.word ? `${round.word} 그림` : "그림 없음";
  if (isDrawnByUser(kept)) return createElement("img", { src: `data:${picture.mime};base64,${picture.data}`, alt });
  const canvas = createElement("canvas", { width: side, height: side, role: "img", ariaLabel: alt });
  if (picture.strokes.length) void finishMusePicture(canvas, picture.strokes, material);
  return canvas;
}

const NEARLY = "거의 맞았어요";

const hintChip = (hint: WordHint): HTMLElement => createElement("span", { className: "drawing-hint", textContent: HINT_NAMES[hint] });

function letterCells(letters: string, initials: string | null): HTMLElement[] {
  const original = initials?.split(" ") ?? [];
  return letters.split(" ").map((part, wordIndex) => {
    const cells = [...part].map((letter, letterIndex) => {
      const cell = createElement("span", { className: "drawing-letter", textContent: letter });
      cell.toggleAttribute("data-open", original[wordIndex]?.[letterIndex] !== undefined && original[wordIndex]?.[letterIndex] !== letter);
      return cell;
    });
    return group("drawing-letter-word", ...cells);
  });
}

const drawnBy = ({ drawer }: KeptRound["round"]): string => (drawer === "user" ? "내 그림" : "뮤즈 그림");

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
  private readonly quiet = button("말수 줄이기", "drawing-chip drawing-quiet", () => this.toggleQuiet());
  private readonly testButton = button("연결 시험", "drawing-chip drawing-connection", () => this.openTests());

  private readonly museCanvas = createElement("canvas", { className: "drawing-paper", ariaLabel: "뮤즈의 그림" });
  private readonly veil = createElement("p", { className: "drawing-veil" });
  private readonly sheet = createElement("div", { className: "drawing-sheet" });
  private readonly board = createElement("div", { className: "drawing-board" });
  private readonly body = createElement("div", { className: "drawing-body" });
  private readonly cards = createElement("div", { className: "drawing-cards" });
  private readonly closeUp = createElement("button", { type: "button", className: "drawing-close-up", hidden: true });
  private readonly speaker = createElement("b", { className: "drawing-speaker" });
  private readonly line = createElement("p", { className: "drawing-line" });
  private readonly talkBox = createElement("button", { type: "button", className: "drawing-talk" });

  private readonly hints = createElement("div", { className: "drawing-hints" });
  private readonly guess = createElement("p", { className: "drawing-guess" });
  private readonly badge = createElement("b", { className: "drawing-badge", hidden: true });
  private readonly status = createElement("p", { className: "drawing-status" });
  private readonly detail = createElement("p", { className: "drawing-note" });
  private readonly colors = group("drawing-colors");
  private readonly widths = group("drawing-widths");
  private readonly eraser = button("지우개", "drawing-tool", () => this.pickEraser());
  private readonly undo = button("되돌리기", "drawing-tool", () => this.pad.undo());
  private readonly wipe = button("전체 지우기", "drawing-tool", () => this.pad.clear());
  private readonly finish = button("다 그렸어요", "drawing-main-button", () => this.game.myTurn?.finishDrawing());
  private readonly tools = group("drawing-tools", this.colors, group("drawing-more-tools", this.widths, this.undo, this.wipe));
  private readonly words = group("drawing-words");
  private readonly answer = createElement("form", { className: "drawing-answer" });
  private readonly input = createElement("input", { type: "text", maxLength: 60, autocomplete: "off", enterKeyHint: "send", placeholder: "무엇일까요?", ariaLabel: "답 적기" });
  private readonly tries = createElement("p", { className: "drawing-tries" });
  private readonly erased = button("지웠어요", "drawing-main-button", () => this.game.myTurn?.endErasing());
  private readonly notWriting = button("글자가 아니에요", "secondary", () => this.game.myTurn?.denyWriting());
  private readonly again = button("다시 묻기", "secondary", () => this.stuckTurn()?.askAgain());
  private readonly skip = button("건너뛰기", "secondary", () => this.stuckTurn()?.skip());
  private readonly saveAgain = button("다시 저장", "secondary", () => this.game.retrySave());
  private readonly next = button("다음 차례", "drawing-main-button", () => this.game.next());
  private readonly replay = button("다시 하기", "drawing-main-button", () => this.game.start());

  private readonly historyButton = button("지난 그림 보기", "secondary", () => this.openHistory());
  private readonly historyBack = button("돌아가기", "secondary", () => this.closeHistory());
  private readonly historySelect = createElement("select", { className: "drawing-history", ariaLabel: "지난 판 선택" });
  private readonly historyGames = new Map<string, DrawingRound[]>();
  private archived: KeptRound[] = [];
  private historyLoading = false;
  private historyError = false;
  private historyRequest = 0;

  private readonly quit = button("그만두기", "secondary", () => this.leaveGame());

  private readonly shelf = new PictureShelf();
  private readonly stage: Stage;
  private readonly title = new TitleScreen({
    start: () => this.game.start(),
    resume: () => this.game.resume(),
    openHistory: () => this.openHistory(),
  });
  private readonly cutScreen = new CutScreen(() => this.game.endCut());
  private readonly restScreen = new RestScreen({ goOn: () => this.game.goOn(), quit: () => this.leaveGame() });
  private readonly muse = group("drawing-muse");
  private readonly endingArt: SceneArt;

  private topicOf: MyTurn["word"] = null;
  private hintsOf = "";
  private view: View = "loading";
  private shownCut: Cut | null = null;
  private timer: number | undefined;
  private motionPreference: MediaQueryList | undefined;
  private readonly changeMotion = (event: MediaQueryListEvent): void => {
    if (event.matches) this.stage.clearVideos();
    else this.fetchPicturesAhead();
  };
  private testing = false;
  private paintRequest: number | undefined;
  private paintedShare = -1;
  private paintedTurn: MuseTurn | null = null;
  private paintedRoundId: string | undefined;
  private offered: MyTurn | null = null;
  private lastSketchAt = 0;
  private saying = 0;
  private sayingAt = 0;
  private said: readonly unknown[] | null = null;
  private cardsOf: readonly KeptRound[] | null = null;
  private readonly thumbnails = new WeakMap<KeptRound, HTMLElement>();

  constructor(private readonly options: DrawingPanelOptions) {
    const host: DrawingHost = {
      now: options.now ?? (() => Date.now()),
      sleep: options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
      random: options.random ?? Math.random,
      usage: options.usage,
    };
    const files = () => options.scenes?.() ?? null;
    this.bust = new Bust(options.bust);
    this.stage = new Stage({ bust: options.bust, files, shelf: this.shelf });
    this.endingArt = new SceneArt({
      files,
      shelf: this.shelf,
      onChange: (picture) => {
        this.muse.dataset.art = picture?.kind ?? "none";
      },
    });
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
      prepareMusePicture,
      staging: { cutMs: (scene) => CUT_MS[scene] },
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
    this.motionPreference ??= sceneMotionPreference();
    this.motionPreference?.addEventListener("change", this.changeMotion);
    this.resized.observe(this.element);
    this.resized.observe(this.board);
    this.resized.observe(this.stage.element);
    this.stage.observeArt(this.resized);
    this.resized.observe(this.endingArt.element);
    this.speak("smile", GREETING);
    void this.game.open();
  }

  close(): void {
    window.clearInterval(this.timer);
    this.timer = undefined;
    this.motionPreference?.removeEventListener("change", this.changeMotion);
    this.motionPreference = undefined;
    this.resized.disconnect();
    this.tests.stop();
    this.testing = false;
    this.historyGames.clear();
    this.historyRequest += 1;
    this.archived = [];
    this.cancelPainting();
    this.input.blur();
    this.game.close();
    this.pad.reset();
    this.render();
    this.stage.clearVideos();
    this.shelf.clear();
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
    this.colors.append(this.eraser);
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

    this.historySelect.addEventListener("change", () => void this.loadHistoryGame(this.historySelect.value));
    const buttons = group("drawing-row drawing-buttons", this.finish, this.erased, this.notWriting, this.again, this.skip, this.saveAgain, this.next, this.replay, this.historyButton, this.historySelect, this.historyBack, this.quit);
    const deck = group("drawing-deck", group("drawing-info", this.hints, this.guess, this.badge, this.status, this.detail), this.words, this.tools, this.tries, this.answer, buttons);
    this.muse.append(this.endingArt.element, this.bust.element, this.talkBox);
    this.closeUp.addEventListener("click", () => this.showCloseUp(null));
    this.body.append(this.board, this.cards, this.muse, deck, this.closeUp);
    this.element.append(bar, this.body, this.stage.element, this.tests.element);
  }

  private get isOpen(): boolean {
    return this.timer !== undefined;
  }

  private get currentView(): View {
    if (this.testing) return "test";
    if (this.historyGames.size) return "history";
    const { game } = this;
    if (game.cut) return "cut";
    if (game.phase === "closed" || game.phase === "loading") return "loading";
    if (game.phase !== "turn") return game.phase;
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
  }

  private render(): void {
    const view = this.currentView;
    const before = this.view;
    this.view = view;
    this.element.dataset.view = view;
    const { game } = this;
    const mine = game.myTurn;
    const isStaged = STAGED.has(view);
    setText(this.speaker, this.options.speaker());
    setText(this.place, this.placeText(view));
    this.renderTopic(view === "choose" ? null : (mine?.word ?? null));
    this.testButton.hidden = !["start", "result", "turn-end"].includes(view);
    this.body.hidden = isStaged;
    this.board.hidden = isStaged || view === "result" || view === "history" || view === "test";
    this.cards.hidden = view !== "result" && view !== "history";
    this.tests.element.hidden = view !== "test";
    this.pad.canvas.hidden = game.museTurn !== null;
    this.museCanvas.hidden = game.museTurn === null;
    this.pad.setOpen(mine?.canDraw ?? false);
    this.tools.hidden = !["draw", "wait", "writing"].includes(view);
    this.tools.inert = !mine?.canDraw;
    this.finish.hidden = view !== "draw";
    this.answer.hidden = view !== "answer";
    this.renderWords(mine);
    this.renderHints(game.museTurn);
    this.renderGuess();
    this.renderButtons(view);
    this.renderTools();
    this.renderSayings();
    this.renderCards();
    this.renderTime();
    this.renderStatus();
    this.paintMuse();
    this.prepareThumbnails();
    if (view === "start" && before !== "start" && before !== "loading") this.stage.clearVideos();
    this.renderStage();
    this.endingArt.show(view === "result" && game.mood !== "void" ? game.mood : null);
    this.fetchPicturesAhead();
    if (view !== before && !this.board.hidden) this.layOut();
    if (view === "choose" && before !== "choose") this.lastSketchAt = this.host.now();
    if (view === "draw" && before === "choose") this.lastSketchAt = this.host.now();
    if (view === "answer" && before !== "answer") {
      this.input.value = "";
      if (!this.options.isPhone()) this.input.focus({ preventScroll: true });
    }
    if (view !== "answer" && before === "answer") this.input.blur();
  }

  private placeText(view: View): string {
    const { game } = this;
    if (game.phase === "turn" || game.phase === "turn-end") return `${game.position} / ${ROUNDS_PER_GAME} · ${game.myTurn ? "내 차례" : "뮤즈 차례"}`;
    return STAGED.has(view) ? "" : DRAWING_GAME_TITLE;
  }

  private renderStage(): void {
    const { game, currentView: view } = this;
    const { cut } = game;
    const isNewCut = cut !== null && cut !== this.shownCut;
    this.shownCut = cut;
    if (!this.isOpen || !STAGED.has(view)) return this.stage.hide();
    const speaker = this.options.speaker();
    if (view === "cut" && cut) {
      this.cutScreen.render({ scene: cut.scene, note: this.cutNote(cut.scene), speaker, line: this.talk.latest });
      this.stage.show(cut.scene, this.cutScreen.element);
      if (isNewCut && !this.options.isPhone()) this.cutScreen.element.focus({ preventScroll: true });
    } else if (view === "rest") {
      this.restScreen.render({ ...countHits(game.kept.map(({ round }) => round)), speaker, line: this.talk.latest });
      this.stage.show("rest", this.restScreen.element);
    } else {
      this.renderTitle(speaker);
      this.stage.show("title", this.title.element);
    }
  }

  private renderTitle(speaker: string): void {
    const { game } = this;
    const finished = game.unfinished.map(({ round }) => round);
    this.title.render({
      isLoading: game.phase !== "start",
      problem: game.loadProblem,
      best: game.best,
      unfinished: finished.length ? { finished: finished.length, hits: countHits(finished).hits } : null,
      calls: callsAhead(finished.length),
      hasHistory: game.history.length > 0,
      speaker,
      line: this.line.textContent,
    });
  }

  private cutNote(scene: CutScene): string {
    const { game } = this;
    if (scene === "new-record") return `${countHits(game.kept.map(({ round }) => round)).hits}/${ROUNDS_PER_GAME}`;
    if (game.phase === "turn") return `${game.position} / ${ROUNDS_PER_GAME}`;
    const word = game.myTurn?.word?.word ?? game.savedTurn?.round.word;
    return word ? `제시어: ${word}` : "";
  }

  private fetchPicturesAhead(): void {
    const { game, view } = this;
    if (!this.isOpen) return;
    const next: SceneName[] = [];
    if (view === "start") next.push("my-turn");
    else if (game.cut && game.phase === "turn") next.push(...TURN_SCENES);
    else if (view === "turn-end" && game.kept.length === ROUNDS_PER_GAME / 2) next.push("rest");
    else if (view === "turn-end" && game.kept.length === ROUNDS_PER_GAME && game.mood !== "void") next.push(game.mood, "new-record");
    this.stage.preload(next);
    if (game.phase === "turn") {
      this.stage.prepareVideo("hit");
      if (game.position === ROUNDS_PER_GAME) this.stage.prepareVideo("new-record");
    }
  }

  private renderWords(turn: MyTurn | null): void {
    this.words.hidden = turn?.phase !== "choose";
    if (turn === this.offered) return;
    this.offered = turn;
    this.words.replaceChildren(
      ...(turn?.options ?? []).map((word) => {
        const choice = button("", "drawing-word", () => turn!.choose(word));
        choice.append(createElement("b", { textContent: word.word }), createElement("span", { textContent: `${HINT_NAMES[word.hint]} · ${LEVEL_NAMES[word.level]}` }));
        return choice;
      }),
    );
  }

  private renderTopic(word: MyTurn["word"]): void {
    if (word === this.topicOf) return;
    this.topicOf = word;
    this.topic.replaceChildren(...(word ? [`제시어: ${word.word}`, hintChip(word.hint)] : []));
  }

  private renderHints(turn: MuseTurn | null): void {
    const isGuessing = turn?.phase === "draw";
    const hint = isGuessing ? turn.wordHint : null;
    const letters = isGuessing ? turn.letters : null;
    const initials = isGuessing ? turn.initials : null;
    this.hints.hidden = !isGuessing;
    const shown = [hint, letters, initials].join();
    if (shown === this.hintsOf) return;
    this.hintsOf = shown;
    this.hints.replaceChildren();
    if (hint) this.hints.append(hintChip(hint));
    if (letters) {
      const cells = group("drawing-letters", ...letterCells(letters, initials));
      cells.role = "img";
      cells.ariaLabel = `초성 ${letters}`;
      this.hints.append(cells);
    }
  }

  private renderGuess(): void {
    const { myTurn, museTurn } = this.game;
    const last = myTurn?.guesses.at(-1) ?? (museTurn?.phase === "draw" ? museTurn.guesses.at(-1) : undefined);
    this.guess.hidden = !last || (museTurn !== null && !last.near);
    if (!last) return;
    const verdict = myTurn?.phase === "writing" ? "글자를 봤어요" : last.correct || last.accepted ? "맞았어요" : last.near ? NEARLY : "아니에요";
    setText(this.guess, `${myTurn ? "뮤즈의" : "내"} 답: ${last.text} · ${verdict}`);
    this.guess.toggleAttribute("data-near", last.near && !last.accepted);
  }

  private renderButtons(view: View): void {
    const { game } = this;
    const mine = game.myTurn;
    const isOver = view === "turn-end";
    this.erased.hidden = view !== "writing" || !mine?.canDraw;
    this.notWriting.hidden = view !== "writing";
    this.saveAgain.hidden = !isOver || game.saveProblem === null;
    this.next.hidden = !isOver || game.saving || game.saveProblem !== null;
    this.next.textContent = game.kept.length === ROUNDS_PER_GAME ? "결과 보기" : game.kept.length === ROUNDS_PER_GAME / 2 ? "잠깐 쉬기" : "다음 차례";
    this.replay.hidden = view !== "result";
    this.historyButton.hidden = view !== "result" || !game.history.length;
    this.historySelect.hidden = this.historyBack.hidden = view !== "history";
    this.quit.hidden = !["choose", "prepare", "turn-end", "result"].includes(view);
    this.quit.textContent = view === "result" ? "처음으로" : "그만두기";
  }

  private renderTools(): void {
    const { pen } = this.pad;
    for (const dot of Array.from(this.colors.querySelectorAll<HTMLElement>(".drawing-color"))) dot.setAttribute("aria-pressed", String(!pen.erasing && dot.dataset.color === pen.color));
    for (const dot of Array.from(this.widths.querySelectorAll<HTMLElement>("button"))) dot.setAttribute("aria-pressed", String(dot.dataset.width === String(pen.width)));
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
    this.again.hidden = !isStuck || !call?.canAskAgain;
    this.skip.hidden = !isStuck || view === "draw";
    const { status, detail } = this.statusText(view, call);
    setText(this.status, status);
    setText(this.detail, detail);
    setText(this.badge, view === "result" && game.standing ? STANDING_NAMES[game.standing.kind] : "");
    this.badge.hidden = this.badge.textContent === "";
    this.status.hidden = status === "";
    this.detail.hidden = detail === "";
    const veil = view === "wait" || view === "prepare" ? this.waitText(call) : view === "choose" ? "그릴 것을 골라 주세요" : "";
    setText(this.veil, veil);
    this.veil.hidden = veil === "";
    const muse = game.museTurn;
    const wrong = muse?.phase === "draw" ? muse.guesses.filter(({ correct }) => !correct).slice(-TRIES_SHOWN).map(({ text, near }) => (near ? `${text}(거의)` : text)) : [];
    setText(this.tries, wrong.length ? `적은 답: ${wrong.join(", ")}` : "");
    this.tries.hidden = wrong.length === 0;
  }

  private waitText(call: MuseCall | null): string {
    if (call?.stuck) return call.facts.kind === "guess" ? "답이 아직 오지 않았어요" : "그림이 아직 오지 않았어요";
    if (call && call.attempts > 1) {
      if (call.route === "agent") return call.facts.kind === "guess" ? "뮤즈를 깨워서 묻고 있어요" : "뮤즈를 깨워서 그림을 부탁해요";
      return call.facts.kind === "guess" ? "다시 물어보고 있어요" : "그림을 다시 부탁하고 있어요";
    }
    return call?.facts.kind === "guess" ? "뮤즈가 그림을 보고 있어요" : "뮤즈가 그림을 준비하고 있어요";
  }

  private statusText(view: View, call: MuseCall | null): { status: string; detail: string } {
    const { game } = this;
    const waited = call ? `${Math.floor(call.waitedMs / 1000)}초째` : "";
    if (call?.state === "failed") return { status: "뮤즈가 답하지 못했어요.", detail: call.problem ?? "" };
    if (view === "choose") return { status: "둘 중 하나를 골라 주세요. 안 고르시면 방이 골라요.", detail: "" };
    if (view === "writing") {
      const canErase = game.myTurn?.canDraw ?? false;
      return { status: canErase ? "그림에 글자가 있는 것 같대요. 지우고 이어서 그려 주세요." : "그림에 글자가 있는 것 같대요.", detail: canErase ? "시계는 멈춰 있어요." : "글자가 아니면 아래를 눌러 주세요. 그대로 두면 못 맞힘으로 세요." };
    }
    if (view === "draw") {
      if (call) return { status: `${this.waitText(call)} · ${waited}`, detail: "계속 그리셔도 돼요." };
      return { status: "", detail: game.myTurn?.calls.length ? "더 그리면 시간이 끝날 때 한 번 더 보여 줘요." : "30초가 되면 뮤즈가 한 번 봐요." };
    }
    if (view === "wait") {
      const seen = call?.task?.openedAt != null ? "그림을 열어 봤어요. 답을 고르고 있어요." : "시계는 멈춰 있어요.";
      return { status: `${this.waitText(call)} · ${waited}`, detail: seen };
    }
    if (view === "prepare") return { status: `${this.waitText(call)} · ${waited}`, detail: "" };
    if (view === "answer") return this.answerText();
    if (view === "turn-end") return this.verdictText();
    if (view === "history") {
      if (this.historyLoading) return { status: "지난 그림을 불러오고 있어요.", detail: "" };
      if (this.historyError) return { status: "지난 그림을 불러오지 못했어요.", detail: "" };
      const { hits, counted } = countHits(this.archived.map(({ round }) => round));
      return { status: counted + "번 중 " + hits + "번 맞힘", detail: "" };
    }
    if (view === "result") {
      const { hits, counted } = countHits(game.kept.map(({ round }) => round));
      const name = MOOD_NAMES[game.mood];
      const skipped = counted < game.kept.length ? [`답이 오지 않은 ${game.kept.length - counted}번은 빼고 셌어요.`] : [];
      return { status: `${counted}번 중 ${hits}번 맞힘${name ? ` · ${name}` : ""}`, detail: [...skipped, ...this.standingText()].join(" ") };
    }
    return { status: "", detail: "" };
  }

  private standingText(): string[] {
    const { standing } = this.game;
    if (!standing?.previous) return [];
    const score = `${standing.previous.hits}/${ROUNDS_PER_GAME}`;
    return [standing.kind === "new-record" ? `지난 최고 기록은 ${score}이었어요.` : `최고 기록은 ${score}이에요.`];
  }

  private answerText(): { status: string; detail: string } {
    const turn = this.game.museTurn!;
    if (turn.phase === "judge") return { status: "마지막 답을 확인하고 있어요.", detail: "" };
    return { status: "", detail: turn.notice ?? "" };
  }

  private verdictText(): { status: string; detail: string } {
    const { game } = this;
    if (game.saveProblem !== null) return { status: "이 차례를 저장하지 못했어요.", detail: game.saveProblem };
    const mine = game.myTurn;
    const round = game.savedTurn?.round;
    if (!mine && !round) return { status: "정답을 확인하고 있어요.", detail: "" };
    const outcome = mine?.outcome ?? round?.outcome ?? "void";
    const word = mine?.word?.word ?? round?.word ?? "";
    return { status: `${OUTCOME_NAMES[outcome]}${word ? ` · 정답: ${word}` : ""}`, detail: game.saving ? "저장하고 있어요." : this.scoreText() };
  }

  private scoreText(): string {
    const { hits, counted } = countHits(this.game.kept.map(({ round }) => round));
    return counted ? `지금까지 ${counted}번 중 ${hits}번 맞혔어요.` : "";
  }

  private leaveGame(): void {
    if (this.game.phase === "result") this.speak("smile", GREETING);
    this.game.quit();
  }

  private openHistory(): void {
    this.historyGames.clear();
    const date = new Intl.DateTimeFormat(undefined, { dateStyle: "short", timeStyle: "short" });
    for (const round of this.game.history) {
      const game = this.historyGames.get(round.gameId);
      if (game) game.push(round);
      else this.historyGames.set(round.gameId, [round]);
    }
    const options = Array.from(this.historyGames, ([id, rounds]) => new Option(
      date.format(rounds[0]!.finishedAt) + " · " + rounds.length + "차례", id,
    ));
    this.historySelect.replaceChildren(...options);
    void this.loadHistoryGame(this.historySelect.value);
  }

  private async loadHistoryGame(gameId: string): Promise<void> {
    const request = ++this.historyRequest;
    const rounds = this.historyGames.get(gameId);
    if (!rounds) return;
    this.historyLoading = true;
    this.historyError = false;
    this.archived = [];
    this.render();
    this.showCloseUp(null);
    try {
      const kept = await Promise.all([...rounds].sort((a, b) => a.position - b.position).map(async (round) => ({
        round, picture: await this.options.port.picture(round.id),
      })));
      if (request === this.historyRequest) this.archived = kept;
    } catch {
      if (request === this.historyRequest) this.historyError = true;
    }
    if (request !== this.historyRequest) return;
    this.historyLoading = false;
    this.render();
  }

  private closeHistory(): void {
    this.historyRequest += 1;
    this.historyGames.clear();
    this.archived = [];
    this.showCloseUp(null);
    this.render();
  }

  private showCloseUp(kept: KeptRound | null, material?: MuseMaterial): void {
    this.closeUp.hidden = kept === null;
    if (!kept) return this.closeUp.replaceChildren();
    const { round } = kept;
    const caption = createElement("span", { className: "drawing-close-up-caption" });
    const guesses = round.guesses.map(({ text }) => text).join(", ");
    caption.append(
      createElement("b", { textContent: `${round.position}. ${round.word || "그림 없음"}` }),
      createElement("span", { textContent: `${drawnBy(round)} · ${OUTCOME_NAMES[round.outcome]}${guesses ? ` · ${round.drawer === "user" ? "뮤즈의 답" : "내 답"}: ${guesses}` : ""}` }),
      createElement("small", { textContent: "누르면 닫혀요" }),
    );
    this.closeUp.replaceChildren(pictureElement(kept, CLOSE_UP_SIDE, material), caption);
    this.closeUp.focus({ preventScroll: true });
  }

  private thumbnail(kept: KeptRound, material?: MuseMaterial): HTMLElement {
    const known = this.thumbnails.get(kept);
    if (known) return known;
    const image = pictureElement(kept, CARD_SIDE, material);
    this.thumbnails.set(kept, image);
    return image;
  }

  private prepareThumbnails(): void {
    const rounds = this.game.kept;
    const identities = rounds.map(({ round }) => round);
    for (const kept of rounds) {
      const { round, picture } = kept;
      if (round.drawer !== "muse" || !picture.strokes.length || this.thumbnails.has(kept)) continue;
      this.thumbnail(kept, materialForTurn(round.gameId, round.position, museVoidsBefore(identities, round.position)));
    }
  }

  private renderCards(): void {
    if (this.view !== "result" && this.view !== "history") {
      if (this.cardsOf) this.showCloseUp(null);
      this.cardsOf = null;
      this.cards.replaceChildren();
      return;
    }
    const rounds = this.view === "history" ? this.archived : this.game.kept;
    if (this.cardsOf === rounds) return;
    this.cardsOf = rounds;
    const identities = rounds.map(({ round }) => round);
    this.cards.replaceChildren(
      ...rounds.map((kept) => {
        const { round } = kept;
        const material = round.drawer === "muse"
          ? materialForTurn(round.gameId, round.position, museVoidsBefore(identities, round.position)) : undefined;
        const card = button("", "drawing-card", () => this.showCloseUp(kept, material));
        card.dataset.outcome = round.outcome;
        const caption = createElement("span", { className: "drawing-card-caption" });
        caption.append(
          createElement("b", { textContent: round.word || "그림 없음" }),
          createElement("span", { textContent: drawnBy(round) }),
          createElement("span", { textContent: OUTCOME_NAMES[round.outcome] }),
        );
        card.append(this.thumbnail(kept, material), caption);
        return card;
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
    void this.stage.bust.show(expression);
    this.showLine(text);
    if (this.isOpen && STAGED.has(this.view)) this.renderStage();
  }

  private showLine(text: string | null): void {
    if (text === null || text === this.line.textContent) return;
    this.line.textContent = text;
    this.line.getAnimations?.().forEach((animation) => animation.cancel());
    this.line.animate?.([{ opacity: 0.2 }, { opacity: 1 }], { duration: 260, easing: "ease-out" });
  }

  private cancelPainting(): void {
    if (this.paintRequest === undefined) return;
    cancelAnimationFrame(this.paintRequest);
    this.paintRequest = undefined;
  }

  private paintMuse(): void {
    const turn = this.game.museTurn;
    if (!turn) {
      this.paintedTurn = null;
      this.cancelPainting();
      return;
    }
    const saved = this.game.savedTurn;
    const roundId = saved?.round.id;
    const share = saved ? 1 : turn.picture ? turn.shown : 0;
    if (turn.clockRuns && share < 1 && this.paintRequest === undefined) {
      this.paintRequest = requestAnimationFrame(() => {
        this.paintRequest = undefined;
        this.paintMuse();
      });
    }
    if (turn === this.paintedTurn && share === this.paintedShare && roundId === this.paintedRoundId) return;
    this.paintedTurn = turn;
    this.paintedShare = share;
    this.paintedRoundId = roundId;
    const strokes = saved?.picture.strokes ?? turn.picture?.strokes ?? [];
    const material = this.game.museMaterial;
    if (share === 1 && this.game.phase === "turn-end") void finishMusePicture(this.museCanvas, strokes, material);
    else paintMusePicture(this.museCanvas, strokes, share, material);
  }

  private layOut(): void {
    const { clientWidth, clientHeight } = this.element;
    this.element.toggleAttribute("data-short", clientHeight > 0 && clientHeight < SHORT_HEIGHT);
    this.element.toggleAttribute("data-narrow", clientWidth > 0 && clientWidth < 640);
    this.stage.layOut();
    this.endingArt.layOut();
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
