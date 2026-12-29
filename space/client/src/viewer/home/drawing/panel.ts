// @ts-nocheck
import { createElement } from "../../desktop/dom";
import type { ExpressionName } from "../../expressions";
import { icon } from "../icons";
import { Bust, type BustSource } from "./bust";
import { PALETTE, ROUNDS_PER_GAME, type DrawingHost, type DrawingRound, type RoomDrawing, type UsageMark } from "./contract";
import { callsAhead, countHits, DrawingGame, type Cut, type CutScene, type KeptRound } from "./game";
import { KOREAN, type LanguagePack } from "./language-pack";
import type { MuseCall } from "./muse-call";
import type { MuseTurn } from "./muse-turn";
import type { MyTurn } from "./my-turn";
import type { WordHint } from "./my-words";
import { materialForTurn, museVoidsBefore, type MuseMaterial } from "./muse-material";
import { finishMusePicture, paintMusePicture, prepareMusePicture } from "./muse-paint";
import { PEN_WIDTHS } from "./sketch";
import { button, group, setText } from "./dom-parts";
import { PictureShelf, SceneArt, sceneMotionPreference } from "./scene-art";
import type { SceneFiles, SceneName } from "./scenes";
import { SketchPad } from "./sketch-pad";
import { Stage } from "./stage";
import { CutScreen, RestScreen, TitleScreen } from "./stage-screens";
import { Talk } from "./talk";
import { TestPanel } from "./test-panel";
import type { Texts } from "./texts";
import { Wording } from "./wording";
import type { Language } from "./word-hints";
import "./drawing.css";
import "./stage.css";
import "./language.css";

export interface LanguageChoice {
  packs: readonly LanguagePack[];
  installed: Language;
  read(): Promise<Language | null>;
  save(language: Language): Promise<void>;
  onShow?(pack: LanguagePack): void;
}

export interface DrawingPanelOptions {
  port: RoomDrawing;
  bust(): BustSource;
  scenes?(): SceneFiles | null;
  speaker(language: Language): string;
  languages?: LanguageChoice;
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
const LANGUAGE_WAIT_MS = 1_500;
const CUT_MS: Readonly<Record<CutScene, number>> = { "my-turn": 1_400, "muse-turn": 1_400, hit: 1_700, miss: 1_700, "new-record": 4_800 };
const TURN_SCENES: readonly CutScene[] = ["my-turn", "muse-turn", "hit", "miss"];
const STAGED: ReadonlySet<View> = new Set(["loading", "start", "cut", "rest"]);

const secondsUp = (ms: number): number => Math.ceil(ms / 1000);

const isDrawnByUser = ({ picture }: KeptRound): boolean => picture.data !== null && picture.mime !== null;

function pictureElement(kept: KeptRound, side: number, texts: Texts, material?: MuseMaterial): HTMLElement {
  const { round, picture } = kept;
  const alt = round.word ? texts.pictureOf(round.word) : texts.noPicture;
  if (isDrawnByUser(kept)) return createElement("img", { src: `data:${picture.mime};base64,${picture.data}`, alt });
  const canvas = createElement("canvas", { width: side, height: side, role: "img", ariaLabel: alt });
  if (picture.strokes.length) void finishMusePicture(canvas, picture.strokes, material);
  return canvas;
}

const hintChip = (hint: WordHint, { hints }: Texts): HTMLElement => createElement("span", { className: "drawing-hint", textContent: hints[hint] });

function letterCells(letters: string, initials: string | null): HTMLElement[] {
  const original = initials?.split(" ") ?? [];
  return letters.split(" ").map((part, wordIndex) => {
    const cells = [...part].map((letter, letterIndex) => {
      const cell = createElement("span", { className: "drawing-letter", textContent: letter });
      cell.toggleAttribute("data-open", original[wordIndex]?.[letterIndex] !== undefined && original[wordIndex]?.[letterIndex] !== letter);
      cell.toggleAttribute("data-blank", letter === "_");
      return cell;
    });
    return group("drawing-letter-word", ...cells);
  });
}

const drawnBy = ({ drawer }: KeptRound["round"], { myPicture, musePicture }: Texts): string => (drawer === "user" ? myPicture : musePicture);

export class DrawingPanel {
  readonly element = createElement("div", { className: "drawing", lang: "ko" });
  private readonly wording = new Wording();
  private readonly bust: Bust;
  private readonly talk: Talk;
  private readonly game: DrawingGame;
  private readonly pad: SketchPad;
  private readonly tests: TestPanel;
  private readonly resized = new ResizeObserver(() => this.layOut());

  private readonly place = createElement("b", { className: "drawing-place" });
  private readonly topic = createElement("span", { className: "drawing-topic" });
  private readonly time = createElement("time", { className: "drawing-time" });
  private readonly quiet = this.wording.button(({ fewerWords }) => fewerWords, "drawing-chip drawing-quiet", () => this.toggleQuiet());
  private readonly testButton = this.wording.button(({ connectionTest }) => connectionTest, "drawing-chip drawing-connection", () => this.openTests());

  private readonly languageSelect = this.wording.name(createElement("select", { className: "drawing-language", hidden: true }), ({ chooseLanguage }) => chooseLanguage);

  private readonly museCanvas = this.wording.name(createElement("canvas", { className: "drawing-paper" }), ({ museDrawing }) => museDrawing);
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
  private readonly eraser = this.wording.button((texts) => texts.eraser, "drawing-tool", () => this.pickEraser());
  private readonly undo = this.wording.button((texts) => texts.undo, "drawing-tool", () => this.pad.undo());
  private readonly wipe = this.wording.button((texts) => texts.wipe, "drawing-tool", () => this.pad.clear());
  private readonly finish = this.wording.button((texts) => texts.finish, "drawing-main-button", () => this.game.myTurn?.finishDrawing());
  private readonly tools = group("drawing-tools", this.colors, group("drawing-more-tools", this.widths, this.undo, this.wipe));
  private readonly words = group("drawing-words");
  private readonly answer = createElement("form", { className: "drawing-answer" });
  private readonly input = this.wording.name(createElement("input", { type: "text", maxLength: 60, autocomplete: "off", enterKeyHint: "send" }), ({ guessLabel }) => guessLabel);
  private readonly tries = createElement("p", { className: "drawing-tries" });
  private readonly erased = this.wording.button((texts) => texts.erased, "drawing-main-button", () => this.game.myTurn?.endErasing());
  private readonly notWriting = this.wording.button((texts) => texts.notWriting, "secondary", () => this.game.myTurn?.denyWriting());
  private readonly again = this.wording.button((texts) => texts.askAgain, "secondary", () => this.stuckTurn()?.askAgain());
  private readonly skip = this.wording.button((texts) => texts.skip, "secondary", () => this.stuckTurn()?.skip());
  private readonly saveAgain = this.wording.button((texts) => texts.saveAgain, "secondary", () => this.game.retrySave());
  private readonly next = button("", "drawing-main-button", () => this.game.next());
  private readonly replay = this.wording.button((texts) => texts.playAgain, "drawing-main-button", () => this.game.start());

  private readonly historyButton = this.wording.button((texts) => texts.seeHistory, "secondary", () => this.openHistory());
  private readonly historyBack = this.wording.button((texts) => texts.goBack, "secondary", () => this.closeHistory());
  private readonly historySelect = this.wording.name(createElement("select", { className: "drawing-history" }), ({ chooseHistory }) => chooseHistory);
  private readonly historyGames = new Map<string, DrawingRound[]>();
  private archived: KeptRound[] = [];
  private historyLoading = false;
  private historyError = false;
  private historyRequest = 0;

  private readonly quit = button("", "secondary", () => this.leaveGame());

  private readonly shelf = new PictureShelf();
  private readonly stage: Stage;
  private readonly title = new TitleScreen({
    start: () => this.game.start(),
    resume: () => this.game.resume(),
    openHistory: () => this.openHistory(),
  }, this.wording);
  private readonly cutScreen = new CutScreen(() => this.game.endCut(), this.wording);
  private readonly restScreen = new RestScreen({ goOn: () => this.game.goOn(), quit: () => this.leaveGame() }, this.wording);
  private readonly muse = group("drawing-muse");
  private readonly endingArt: SceneArt;

  private chosen: LanguagePack;
  private shownPack: LanguagePack = KOREAN;
  private picked = false;
  private notKept = false;
  private keeping: Promise<void> = Promise.resolve();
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
  private thumbnails = new WeakMap<KeptRound, HTMLElement>();

  constructor(private readonly options: DrawingPanelOptions) {
    const host: DrawingHost = {
      now: options.now ?? (() => Date.now()),
      sleep: options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
      random: options.random ?? Math.random,
      usage: options.usage,
    };
    this.chosen = this.packOf(options.languages?.installed ?? "ko");
    this.showLanguage(this.chosen);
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
      texts: () => this.texts,
    });
    this.wording.name(this.pad.canvas, ({ pad }) => pad);
    this.game = new DrawingGame(options.port, {
      ...host,
      hasInk: () => this.pad.hasInk,
      takePicture: () => this.pad.picture(),
      clearPaper: () => this.pad.reset(),
      prepareMusePicture,
      staging: { cutMs: (scene) => CUT_MS[scene] },
      chosenLanguage: () => this.chosen,
      languageOf: (language) => this.packOf(language),
      onChange: () => this.render(),
    }, this.talk);
    this.tests = new TestPanel(options.port, host, () => this.closeTests(), this.wording, () => this.shownPack);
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
    this.speak("smile", this.texts.greeting);
    void this.game.open(this.readLanguage());
  }

  private get texts(): Texts {
    return this.wording.texts;
  }

  private packOf(language: Language): LanguagePack {
    return this.options.languages?.packs.find((pack) => pack.language === language) ?? KOREAN;
  }

  private get languageNow(): LanguagePack {
    const { phase, language } = this.game;
    return ["turn", "turn-end", "rest", "result"].includes(phase) ? language : this.chosen;
  }

  private showLanguage(pack: LanguagePack): void {
    this.shownPack = pack;
    this.element.lang = pack.language;
    this.languageSelect.value = pack.language;
    this.topicOf = null;
    this.hintsOf = "";
    this.offered = null;
    this.cardsOf = null;
    this.thumbnails = new WeakMap();
    this.topic.replaceChildren();
    this.hints.replaceChildren();
    this.wording.use(pack.texts);
    this.options.languages?.onShow?.(pack);
  }

  private async readLanguage(): Promise<void> {
    const { languages } = this.options;
    if (!languages) return;
    this.picked = this.notKept;
    this.element.toggleAttribute("data-language-pending", true);
    const reveal = () => this.element.toggleAttribute("data-language-pending", false);
    const waited = window.setTimeout(reveal, LANGUAGE_WAIT_MS);
    try {
      await this.keeping;
      const saved = await languages.read();
      if (!this.picked && this.isOpen) this.useLanguage(this.packOf(saved ?? languages.installed));
    } catch {
      return;
    } finally {
      window.clearTimeout(waited);
      reveal();
    }
  }

  private useLanguage(pack: LanguagePack): void {
    if (pack === this.chosen) return;
    this.chosen = pack;
    this.render();
    if (["loading", "start"].includes(this.game.phase)) this.speak("smile", this.texts.greeting);
  }

  private chooseLanguage(language: Language): void {
    const { languages } = this.options;
    if (!languages) return;
    this.picked = true;
    this.useLanguage(this.packOf(language));
    this.keeping = this.keeping.then(async () => {
      if (this.chosen.language !== language) return;
      let notKept = false;
      try {
        await languages.save(language);
      } catch {
        notKept = true;
      }
      if (this.chosen.language !== language) return;
      this.notKept = notKept;
      this.render();
    });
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
    const back = createElement("button", { type: "button", className: "drawing-back chat-back", innerHTML: icon("back") });
    this.wording.name(back, ({ home }) => home);
    back.addEventListener("click", () => this.options.onExit());
    this.quiet.setAttribute("aria-pressed", "false");
    const bar = createElement("header", { className: "drawing-bar" });
    bar.append(back, this.place, this.topic, this.time, this.languageSelect, this.quiet, this.testButton);
    const packs = this.options.languages?.packs ?? [];
    this.languageSelect.append(...packs.map(({ language, name }) => createElement("option", { value: language, textContent: name, lang: language })));
    this.languageSelect.value = this.chosen.language;
    this.languageSelect.addEventListener("change", () => this.chooseLanguage(this.languageSelect.value as Language));

    this.sheet.append(this.pad.canvas, this.museCanvas, this.veil);
    this.board.append(this.sheet);
    this.talkBox.append(this.speaker, this.line);
    this.line.setAttribute("aria-live", "polite");
    this.talkBox.addEventListener("click", () => this.nextSaying());
    this.status.setAttribute("role", "status");

    for (const { name, color } of PALETTE) {
      const dot = button("", "drawing-color", () => this.pickColor(color));
      this.wording.name(dot, ({ penLabel, colors }) => penLabel(colors[name]));
      dot.dataset.color = color;
      dot.style.setProperty("--pen", color);
      this.colors.append(dot);
    }
    this.colors.append(this.eraser);
    for (const [index, { width }] of PEN_WIDTHS.entries()) {
      const dot = button("", "drawing-width", () => this.pickWidth(width));
      this.wording.name(dot, ({ widthLabel, widths }) => widthLabel(widths[index]!));
      dot.dataset.width = String(width);
      dot.style.setProperty("--pen-width", `${3 + width * 2}px`);
      this.widths.append(dot);
    }
    const send = this.wording.text(createElement("button", { type: "submit" }), ({ submitGuess }) => submitGuess);
    this.wording.keep(({ guessPlaceholder }) => {
      this.input.placeholder = guessPlaceholder;
    });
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
    const pack = this.languageNow;
    if (pack !== this.shownPack) this.showLanguage(pack);
    const view = this.currentView;
    const before = this.view;
    this.view = view;
    this.element.dataset.view = view;
    const { game } = this;
    const mine = game.myTurn;
    const isStaged = STAGED.has(view);
    setText(this.speaker, this.options.speaker(pack.language));
    setText(this.place, this.placeText(view));
    this.renderTopic(view === "choose" ? null : (mine?.word ?? null));
    this.languageSelect.hidden = view !== "start" || !this.options.languages;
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
    if (game.phase === "turn" || game.phase === "turn-end") return `${game.position} / ${ROUNDS_PER_GAME} · ${game.myTurn ? this.texts.myTurn : this.texts.museTurn}`;
    return STAGED.has(view) ? "" : this.texts.title;
  }

  private renderStage(): void {
    const { game, currentView: view } = this;
    const { cut } = game;
    const isNewCut = cut !== null && cut !== this.shownCut;
    this.shownCut = cut;
    if (!this.isOpen || !STAGED.has(view)) return this.stage.hide();
    const speaker = this.options.speaker(this.shownPack.language);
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
      notice: this.notKept ? this.texts.languageNotKept : "",
      speaker,
      line: this.line.textContent,
    });
  }

  private cutNote(scene: CutScene): string {
    const { game } = this;
    if (scene === "new-record") return `${countHits(game.kept.map(({ round }) => round)).hits}/${ROUNDS_PER_GAME}`;
    if (game.phase === "turn") return `${game.position} / ${ROUNDS_PER_GAME}`;
    const word = game.myTurn?.word?.word ?? game.savedTurn?.round.word;
    return word ? this.texts.topic(word) : "";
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
        choice.append(createElement("b", { textContent: word.word }), createElement("span", { textContent: `${this.texts.hints[word.hint]} · ${this.texts.levels[word.level]}` }));
        return choice;
      }),
    );
  }

  private renderTopic(word: MyTurn["word"]): void {
    if (word === this.topicOf) return;
    this.topicOf = word;
    this.topic.replaceChildren(...(word ? [this.texts.topic(word.word), hintChip(word.hint, this.texts)] : []));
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
    if (hint) this.hints.append(hintChip(hint, this.texts));
    if (letters) {
      const cells = group("drawing-letters", ...letterCells(letters, initials));
      cells.role = "img";
      cells.ariaLabel = this.texts.lettersLabel(letters);
      this.hints.append(cells);
    }
  }

  private renderGuess(): void {
    const { myTurn, museTurn } = this.game;
    const last = myTurn?.guesses.at(-1) ?? (museTurn?.phase === "draw" ? museTurn.guesses.at(-1) : undefined);
    this.guess.hidden = !last || (museTurn !== null && !last.near);
    if (!last) return;
    const { verdicts, museAnswer, myAnswer } = this.texts;
    const verdict = myTurn?.phase === "writing" ? verdicts.writing : last.correct || last.accepted ? verdicts.correct : last.near ? verdicts.near : verdicts.wrong;
    setText(this.guess, (myTurn ? museAnswer : myAnswer)(last.text, verdict));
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
    this.next.textContent = game.kept.length === ROUNDS_PER_GAME ? this.texts.seeResult : game.kept.length === ROUNDS_PER_GAME / 2 ? this.texts.takeRest : this.texts.nextTurn;
    this.replay.hidden = view !== "result";
    this.historyButton.hidden = view !== "result" || !game.history.length;
    this.historySelect.hidden = this.historyBack.hidden = view !== "history";
    this.quit.hidden = !["choose", "prepare", "turn-end", "result"].includes(view);
    this.quit.textContent = view === "result" ? this.texts.toTitle : this.texts.quit;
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
      if (mine?.phase === "choose") text = this.texts.seconds(secondsUp(mine.chooseLeftMs));
      else if (mine?.phase === "writing") text = this.texts.seconds(secondsUp(mine.eraseLeftMs));
      else if (mine) text = this.texts.seconds(secondsUp(mine.leftMs));
      else if (muse && muse.phase !== "prepare") text = this.texts.seconds(secondsUp(muse.leftMs));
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
    setText(this.badge, view === "result" && game.standing ? this.texts.standings[game.standing.kind] : "");
    this.badge.hidden = this.badge.textContent === "";
    this.status.hidden = status === "";
    this.detail.hidden = detail === "";
    const veil = view === "wait" || view === "prepare" ? this.waitText(call) : view === "choose" ? this.texts.pickOne : "";
    setText(this.veil, veil);
    this.veil.hidden = veil === "";
    const muse = game.museTurn;
    const wrong = muse?.phase === "draw" ? muse.guesses.filter(({ correct }) => !correct).slice(-TRIES_SHOWN).map(({ text, near }) => (near ? this.texts.nearTry(text) : text)) : [];
    setText(this.tries, wrong.length ? this.texts.tries(wrong) : "");
    this.tries.hidden = wrong.length === 0;
  }

  private waitText(call: MuseCall | null): string {
    const waiting = call?.facts.kind === "guess" ? this.texts.waitGuess : this.texts.waitPicture;
    if (call?.stuck) return waiting.slow;
    if (call && call.attempts > 1) return call.route === "agent" ? waiting.awake : waiting.again;
    return waiting.first;
  }

  private statusText(view: View, call: MuseCall | null): { status: string; detail: string } {
    const { game, texts } = this;
    const waited = call ? texts.waited(Math.floor(call.waitedMs / 1000)) : "";
    if (call?.state === "failed") return { status: texts.museFailed, detail: texts.problem(call.problem ?? "") };
    if (view === "choose") return { status: texts.pickOneStatus, detail: "" };
    if (view === "writing") {
      const canErase = game.myTurn?.canDraw ?? false;
      return { status: canErase ? texts.writingSeenErase : texts.writingSeen, detail: canErase ? texts.clockStopped : texts.notWritingNote };
    }
    if (view === "draw") {
      if (call) return { status: `${this.waitText(call)} · ${waited}`, detail: texts.keepDrawing };
      return { status: "", detail: game.myTurn?.calls.length ? texts.drawMore : texts.halfwayLook };
    }
    if (view === "wait") {
      const seen = call?.task?.openedAt != null ? texts.museOpened : texts.clockStopped;
      return { status: `${this.waitText(call)} · ${waited}`, detail: seen };
    }
    if (view === "prepare") return { status: `${this.waitText(call)} · ${waited}`, detail: "" };
    if (view === "answer") return this.answerText();
    if (view === "turn-end") return this.verdictText();
    if (view === "history") {
      if (this.historyLoading) return { status: texts.historyLoading, detail: "" };
      if (this.historyError) return { status: texts.historyFailed, detail: "" };
      const { hits, counted } = countHits(this.archived.map(({ round }) => round));
      return { status: texts.score(counted, hits), detail: "" };
    }
    if (view === "result") {
      const { hits, counted } = countHits(game.kept.map(({ round }) => round));
      const name = texts.moods[game.mood];
      const skipped = counted < game.kept.length ? [texts.leftOut(game.kept.length - counted)] : [];
      return { status: `${texts.score(counted, hits)}${name ? ` · ${name}` : ""}`, detail: [...skipped, ...this.standingText()].join(" ") };
    }
    return { status: "", detail: "" };
  }

  private standingText(): string[] {
    const { standing } = this.game;
    if (!standing?.previous) return [];
    const score = `${standing.previous.hits}/${ROUNDS_PER_GAME}`;
    return [(standing.kind === "new-record" ? this.texts.previousBest : this.texts.currentBest)(score)];
  }

  private answerText(): { status: string; detail: string } {
    const turn = this.game.museTurn!;
    if (turn.phase === "judge") return { status: this.texts.checkingLast, detail: "" };
    return { status: "", detail: turn.notice ?? "" };
  }

  private verdictText(): { status: string; detail: string } {
    const { game, texts } = this;
    if (game.saveProblem !== null) return { status: texts.notSaved, detail: texts.problem(game.saveProblem) };
    const mine = game.myTurn;
    const round = game.savedTurn?.round;
    if (!mine && !round) return { status: texts.checkingAnswer, detail: "" };
    const outcome = mine?.outcome ?? round?.outcome ?? "void";
    const word = mine?.word?.word ?? round?.word ?? "";
    return { status: `${texts.outcomes[outcome]}${word ? ` · ${texts.answerIs(word)}` : ""}`, detail: game.saving ? texts.saving : this.scoreText() };
  }

  private scoreText(): string {
    const { hits, counted } = countHits(this.game.kept.map(({ round }) => round));
    return counted ? this.texts.scoreSoFar(counted, hits) : "";
  }

  private leaveGame(): void {
    const wasOver = this.game.phase === "result";
    if (wasOver) this.speak("smile", this.chosen.texts.greeting);
    this.game.quit();
  }

  private openHistory(): void {
    this.historyGames.clear();
    const date = new Intl.DateTimeFormat(this.texts.historyLocale, { dateStyle: "short", timeStyle: "short" });
    for (const round of this.game.history) {
      const game = this.historyGames.get(round.gameId);
      if (game) game.push(round);
      else this.historyGames.set(round.gameId, [round]);
    }
    const options = Array.from(this.historyGames, ([id, rounds]) => new Option(
      date.format(rounds[0]!.finishedAt) + " · " + this.texts.turns(rounds.length), id,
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
    const { texts } = this;
    const caption = createElement("span", { className: "drawing-close-up-caption" });
    const guesses = round.guesses.map(({ text }) => text).join(", ");
    caption.append(
      createElement("b", { textContent: `${round.position}. ${round.word || texts.noPicture}` }),
      createElement("span", { textContent: `${drawnBy(round, texts)} · ${texts.outcomes[round.outcome]}${guesses ? ` · ${(round.drawer === "user" ? texts.museAnswers : texts.myAnswers)(guesses)}` : ""}` }),
      createElement("small", { textContent: texts.pressToClose }),
    );
    this.closeUp.replaceChildren(pictureElement(kept, CLOSE_UP_SIDE, texts, material), caption);
    this.closeUp.focus({ preventScroll: true });
  }

  private thumbnail(kept: KeptRound, material?: MuseMaterial): HTMLElement {
    const known = this.thumbnails.get(kept);
    if (known) return known;
    const image = pictureElement(kept, CARD_SIDE, this.texts, material);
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
          createElement("b", { textContent: round.word || this.texts.noPicture }),
          createElement("span", { textContent: drawnBy(round, this.texts) }),
          createElement("span", { textContent: this.texts.outcomes[round.outcome] }),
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
