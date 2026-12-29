// @ts-nocheck
import {
  AUTO_ATTEMPTS,
  createGameId,
  createId,
  MOST_SENDS,
  ROUNDS_PER_GAME,
  type DrawingHost,
  type DrawingRound,
  type FinishedTurn,
  type Picture,
  type RoomDrawing,
  type RoundPicture,
  type Stroke,
} from "./contract";
import { KOREAN, type LanguagePack } from "./language-pack";
import { MuseCall } from "./muse-call";
import { materialForTurn, museVoidsBefore, type MuseMaterial } from "./muse-material";
import { MuseTurn } from "./muse-turn";
import { MyTurn } from "./my-turn";
import { offerWords, planKinds, type WordKind } from "./my-words";
import { bestGame, countHits, isMyPosition, moodOf, standingOf, type GameScore, type Standing } from "./score";
import type { ResultMood, Saying, Situation, Talk } from "./talk";
import { languageOfGame, type Language } from "./word-hints";

export { countHits, isMyPosition, MOOD_NAMES, moodOf } from "./score";

export type GamePhase = "closed" | "loading" | "start" | "turn" | "turn-end" | "rest" | "result";
export type CutScene = "my-turn" | "muse-turn" | "hit" | "miss" | "new-record";

export interface Cut {
  scene: CutScene;
  endsAt: number;
}

export interface Staging {
  cutMs(scene: CutScene): number;
}

export interface GameHost extends DrawingHost {
  hasInk(): boolean;
  takePicture(): Picture;
  clearPaper(): void;
  prepareMusePicture?(strokes: readonly Stroke[], material: MuseMaterial): Promise<void>;
  staging?: Staging;
  chosenLanguage?(): LanguagePack;
  languageOf?(language: Language): LanguagePack;
  onChange(): void;
}

export interface KeptRound {
  round: DrawingRound;
  picture: RoundPicture;
}

interface PreparedMuse {
  position: number;
  roundId: string;
  call: MuseCall;
  turn: MuseTurn | null;
}

const RECENT_WORDS = 20;
const LINES_WHILE_DRAWING: readonly { situation: Situation; at: number }[] = [
  { situation: "drawing-first", at: 0.3 },
  { situation: "drawing", at: 0.6 },
  { situation: "drawing-last", at: 0.9 },
];
const LINE_GAP_MS = 2_200;
const LONG_THINK_MS = 14_000;
const REMARK_AFTER_MS = 3_200;
const MIDWAY = ROUNDS_PER_GAME / 2;
const HITS_IN_A_ROW = 3;
const MISSES_IN_A_ROW = 2;
const LEAVABLE: ReadonlySet<GamePhase> = new Set(["turn", "turn-end", "rest", "result"]);

type Judged = Pick<DrawingRound, "outcome">;

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function midwayRemark(rounds: readonly Judged[]): Situation {
  const { hits, counted } = countHits(rounds);
  return counted > 0 && hits * 2 >= counted ? "midway-many" : "midway-few";
}

export function remarkAfter(rounds: readonly Judged[]): Situation | null {
  if (rounds.length === MIDWAY && countHits(rounds).counted > 0) return midwayRemark(rounds);
  const last = rounds.at(-1)?.outcome;
  if (last === undefined || last === "void") return null;
  const outcomes = rounds.map(({ outcome }) => outcome).filter((outcome) => outcome !== "void");
  const inARow = outcomes.length - 1 - outcomes.lastIndexOf(last === "hit" ? "miss" : "hit");
  if (last === "hit") return inARow >= HITS_IN_A_ROW ? "hit-streak" : null;
  return inARow >= MISSES_IN_A_ROW && rounds.length < ROUNDS_PER_GAME ? "miss-streak" : null;
}

export function museWordLists(gameId: string, finished: readonly (boolean | null)[]): boolean[] {
  const startsNew = parseInt(gameId.slice(-1), 16) % 2 === 0;
  const plan = Array.from({ length: ROUNDS_PER_GAME / 2 }, (_, index) => (index % 2 === 0) === startsNew);
  const played = finished.map((isNew, index) => isNew ?? plan[index]!);
  const left = plan.slice(played.length);
  let newLeft = Math.max(0, plan.filter(Boolean).length - played.filter(Boolean).length);
  const next = left.map((preferNew, index) => {
    const useNew = newLeft > 0 && (preferNew || newLeft >= left.length - index);
    if (useNew) newLeft -= 1;
    return useNew;
  });
  return [...played, ...next];
}

export function kindsLeft(plan: readonly WordKind[], finished: readonly (WordKind | null)[]): WordKind[] {
  const left = [...plan];
  for (const kind of finished) {
    const at = kind === null ? -1 : left.indexOf(kind);
    if (at >= 0) left.splice(at, 1);
  }
  return left.slice(left.length - (plan.length - finished.length));
}

export function callsAhead(finished: number): { least: number; most: number } {
  const positions = Array.from({ length: ROUNDS_PER_GAME - finished }, (_, index) => finished + index + 1);
  const mine = positions.filter(isMyPosition).length;
  return { least: positions.length, most: (positions.length + mine * (MOST_SENDS - 1)) * AUTO_ATTEMPTS };
}

export class DrawingGame {
  phase: GamePhase = "closed";
  turn: MyTurn | MuseTurn | null = null;
  position = 1;
  kept: KeptRound[] = [];
  unfinished: KeptRound[] = [];
  saving = false;
  saveProblem: string | null = null;
  loadProblem: string | null = null;
  sayings: readonly Saying[] = [];
  history: DrawingRound[] = [];
  cut: Cut | null = null;
  standing: Standing | null = null;
  language: LanguagePack = KOREAN;
  private gameId = "";
  private kinds: (WordKind | null)[] = [];
  private museLists: boolean[] = [];
  private prepared: PreparedMuse | null = null;
  private opening = 0;
  private pendingSave: Promise<void> | null = null;
  private linesSaid = 0;

  constructor(
    private readonly port: RoomDrawing,
    private readonly host: GameHost,
    readonly talk: Talk,
  ) {}

  get myTurn(): MyTurn | null {
    return this.turn instanceof MyTurn ? this.turn : null;
  }

  get museTurn(): MuseTurn | null {
    return this.turn instanceof MuseTurn ? this.turn : null;
  }

  get museMaterial(): MuseMaterial {
    return this.materialAt(this.position);
  }

  private materialAt(position: number): MuseMaterial {
    return materialForTurn(this.gameId, position, museVoidsBefore(this.kept.map(({ round }) => round), position));
  }

  get lastRound(): KeptRound | null {
    return this.kept.at(-1) ?? null;
  }

  get savedTurn(): KeptRound | null {
    const last = this.lastRound;
    return this.phase === "turn-end" && last?.round.position === this.position ? last : null;
  }

  get mood(): ResultMood {
    return moodOf(this.kept.map(({ round }) => round));
  }

  get best(): GameScore | null {
    return this.loadProblem === null ? bestGame(this.history) : null;
  }

  async open(prepared?: Promise<void>): Promise<void> {
    if (this.phase !== "closed") return;
    const opening = ++this.opening;
    this.phase = "loading";
    this.loadProblem = null;
    this.host.onChange();
    try {
      if (this.pendingSave) await this.pendingSave;
      if (opening !== this.opening) return;
      const [history] = await Promise.all([this.port.rounds(), prepared]);
      const latest = history[0]?.gameId;
      const rounds = history.filter(({ gameId }) => gameId === latest).sort((left, right) => left.position - right.position);
      const isUnfinished = rounds.length > 0 && rounds.length < ROUNDS_PER_GAME;
      const unfinished = isUnfinished
        ? await Promise.all(rounds.map(async (round) => ({ round, picture: await this.port.picture(round.id) })))
        : [];
      if (opening !== this.opening) return;
      this.history = history;
      this.unfinished = unfinished;
    } catch (error) {
      if (opening !== this.opening) return;
      this.loadProblem = messageOf(error);
      this.unfinished = [];
    }
    this.phase = "start";
    this.host.onChange();
  }

  close(): void {
    this.opening += 1;
    this.turn?.leave();
    this.prepared?.call.stop();
    this.prepared = null;
    this.turn = null;
    this.cut = null;
    this.talk.clear();
    this.phase = "closed";
  }

  start(): void {
    const opener = this.phase === "result" ? "play-again" : "game-start";
    const language = this.chosenLanguage;
    this.begin(createGameId(language.language), language, [], false);
    this.talk.say(opener);
  }

  quit(): void {
    if (!LEAVABLE.has(this.phase)) return;
    const isMidway = this.phase !== "result";
    this.close();
    this.speak(this.chosenLanguage);
    this.host.clearPaper();
    if (isMidway) this.talk.say("quit-midway");
    void this.open();
  }

  resume(): void {
    const [first] = this.unfinished;
    if (!first) return;
    const { gameId } = first.round;
    this.begin(gameId, this.host.languageOf?.(languageOfGame(gameId)) ?? KOREAN, this.unfinished, true);
  }

  next(): void {
    if (this.cut || this.phase !== "turn-end" || this.saving || this.saveProblem !== null) return;
    if (this.host.staging && this.kept.length === MIDWAY) return this.rest();
    if (this.kept.length < ROUNDS_PER_GAME) return this.play(this.kept.length + 1);
    this.finishGame();
  }

  goOn(): void {
    if (this.phase === "rest") this.play(this.kept.length + 1);
  }

  endCut(): void {
    if (!this.cut) return;
    this.cut = null;
    if (this.phase === "turn") this.turn?.release();
    this.host.onChange();
  }

  retrySave(): void {
    if (this.saving || this.saveProblem === null) return;
    this.pendingSave = this.save();
  }

  tick(): void {
    if (this.cut && this.host.now() >= this.cut.endsAt) this.endCut();
    this.turn?.tick();
    this.talk.tick();
    const turn = this.museTurn;
    if (!turn?.clockRuns) return;
    const line = LINES_WHILE_DRAWING[this.linesSaid];
    if (line && turn.shown >= line.at) {
      this.talk.chat(line.situation, turn.picture?.lines[this.linesSaid] ?? null, LINE_GAP_MS);
      this.linesSaid += 1;
    } else if (turn.shown === 1 && turn.quietMs >= LONG_THINK_MS && turn.leftMs > 5_000) {
      this.talk.chat("my-long-think");
    }
  }

  private get chosenLanguage(): LanguagePack {
    return this.host.chosenLanguage?.() ?? KOREAN;
  }

  private speak(language: LanguagePack): void {
    this.talk.lines = language.lines;
  }

  private openCut(scene: CutScene): boolean {
    const lasts = this.host.staging?.cutMs(scene) ?? 0;
    this.cut = lasts > 0 ? { scene, endsAt: this.host.now() + lasts } : null;
    if (this.cut) this.talk.clear();
    return this.cut !== null;
  }

  private rest(): void {
    this.phase = "rest";
    this.turn = null;
    this.talk.say(midwayRemark(this.kept.map(({ round }) => round)));
    this.host.onChange();
  }

  private finishGame(): void {
    this.phase = "result";
    this.turn = null;
    this.sayings = this.talk.result(this.mood);
    this.standing = this.loadProblem === null ? standingOf(this.kept.map(({ round }) => round), this.history) : null;
    if (this.standing?.kind === "new-record" && this.openCut("new-record")) this.talk.say("new-record");
    this.host.onChange();
  }

  private begin(gameId: string, language: LanguagePack, kept: KeptRound[], saysWhoseTurn: boolean): void {
    this.gameId = gameId;
    this.language = language;
    this.speak(language);
    this.kept = [...kept];
    this.unfinished = [];
    this.sayings = [];
    this.standing = null;
    this.saving = false;
    this.prepared?.call.stop();
    this.prepared = null;
    const finished = kept.map(({ round: { drawer, word, kind } }) => (drawer === "muse" ? kind : language.words.kindOf(word)));
    this.kinds = [...finished, ...kindsLeft(planKinds(() => this.host.random()), finished)];
    const finishedMuse = kept.filter(({ round }) => round.drawer === "muse")
      .map(({ round }) => round.word === "" ? null : round.kind === null);
    this.museLists = museWordLists(gameId, finishedMuse);
    this.talk.startGame();
    const position = kept.length + 1;
    this.play(position, saysWhoseTurn);
    if (isMyPosition(position)) this.prepare(position + 1);
  }

  private play(position: number, saysWhoseTurn = true): void {
    this.position = position;
    this.phase = "turn";
    this.saveProblem = null;
    this.linesSaid = 0;
    this.talk.clear();
    this.host.clearPaper();
    const scene = isMyPosition(position) ? "my-turn" : "muse-turn";
    const held = this.openCut(scene);
    if (held && saysWhoseTurn) this.talk.say(scene);
    if (isMyPosition(position)) this.playMine(held);
    else this.playMuse(position, held);
    this.host.onChange();
  }

  private kindAt(position: number): WordKind | undefined {
    return this.kinds[position - 1] ?? undefined;
  }

  private playMine(held: boolean): void {
    const { port, host, language } = this;
    const recent = this.history.filter(({ drawer, gameId }) => drawer === "user" && languageOfGame(gameId) === language.language).slice(0, RECENT_WORDS).map(({ word }) => word);
    const turn: MyTurn = new MyTurn(port, {
      now: () => host.now(),
      sleep: (ms) => host.sleep(ms),
      random: () => host.random(),
      usage: () => host.usage(),
      texts: language.texts,
      language,
      hasInk: () => host.hasInk(),
      takePicture: () => host.takePicture(),
      onChange: () => host.onChange(),
      onEvent: (event) => {
        if (turn !== this.turn) return;
        if (event.kind === "began") this.talk.say("my-start");
        else if (event.kind === "sent") this.talk.say(event.early ? "all-sent" : "half-sent");
        else if (event.kind === "ten-left") this.talk.say("ten-left");
        else if (event.kind === "writing") this.talk.say("saw-writing");
        else if (event.kind === "guessed") {
          this.talk.say("muse-guess", { 추측: event.guess }, event.line);
          this.talk.sayAfter(4_000, event.near ? "muse-near" : "muse-wrong");
        } else this.finishTurn();
      },
    }, createId("round"), offerWords(recent, () => host.random(), this.kindAt(this.position), language.words), held);
    this.turn = turn;
  }

  private playMuse(position: number, held: boolean): void {
    this.prepare(position);
    const prepared = this.prepared!;
    const { host } = this;
    const turn: MuseTurn = new MuseTurn(this.port, {
      ...(host.prepareMusePicture && {
        preparePicture: ({ strokes }) => host.prepareMusePicture!(strokes, this.materialAt(position)),
      }),
      now: () => host.now(),
      sleep: (ms) => host.sleep(ms),
      random: () => host.random(),
      usage: () => host.usage(),
      texts: this.language.texts,
      onChange: () => host.onChange(),
      onEvent: (event) => {
        if (turn !== this.turn) return;
        if (event.kind === "waiting") this.talk.say("brush-wait");
        else if (event.kind === "ready") this.prepare(position + 2);
        else if (event.kind === "began") this.talk.say(position === ROUNDS_PER_GAME ? "last-turn" : "brush-up");
        else if (event.kind === "wrong") this.talk.say(event.near ? "my-near" : "my-wrong");
        else this.finishTurn();
      },
    }, prepared.roundId, prepared.call, held);
    prepared.turn = turn;
    this.turn = turn;
    turn.start();
  }

  private prepare(position: number): void {
    if (position > ROUNDS_PER_GAME || isMyPosition(position) || this.prepared?.position === position) return;
    const roundId = createId("round");
    const taskId = createId("task");
    const kind = this.kindAt(position);
    const newList = this.museLists[position / 2 - 1];
    const { host, language: { language, texts } } = this;
    const prepared: PreparedMuse = {
      position,
      roundId,
      turn: null,
      call: new MuseCall(
        this.port,
        { now: () => host.now(), sleep: (ms) => host.sleep(ms), random: () => host.random(), usage: () => host.usage(), texts },
        { taskId, kind: "pictures", sequence: 1, route: "inference" },
        (route, attempt) => this.port.askPictures({
          ...(language !== "ko" && { language }), taskId, roundId, count: 1, route, attempt, ...(kind ? { kinds: [kind] } : {}), ...(newList ? { wordList: "new" } : {}),
        }),
        (call) => {
          const picture = call.task?.pictures[0];
          if (!prepared.turn && call.state === "answered" && picture) {
            this.host.prepareMusePicture?.(picture.strokes, this.materialAt(position)).catch(() => {});
          }
          prepared.turn?.callChanged();
        },
      ),
    };
    this.prepared = prepared;
  }

  private finishTurn(): void {
    const { turn } = this;
    if (!turn || turn.outcome === null) return;
    this.phase = "turn-end";
    if (turn.outcome === "void") {
      this.cut = null;
      this.talk.say("skipped");
    } else {
      this.openCut(turn.outcome);
      if (turn instanceof MyTurn) this.sayMyEnd(turn);
    }
    if (turn instanceof MuseTurn) this.prepare(this.position + 2);
    this.pendingSave = this.save();
  }

  private sayMyEnd(turn: MyTurn): void {
    const last = turn.guesses.at(-1);
    const slots = { 정답: turn.word?.word ?? null, 추측: last?.text ?? null };
    if (turn.outcome === "hit") this.talk.say("muse-hit", slots, turn.hitLine);
    else this.talk.say(last?.near ? "muse-nearly" : "muse-missed", slots);
  }

  private remark(): void {
    if (this.host.staging && this.kept.length === MIDWAY) return;
    const situation = remarkAfter(this.kept.map(({ round }) => round));
    if (situation) this.talk.sayAfter(REMARK_AFTER_MS, situation);
  }

  private finished(turn: MyTurn | MuseTurn): FinishedTurn {
    const shared = {
      roundId: turn.roundId,
      gameId: this.gameId,
      position: this.position,
      drawer: turn.drawer,
      outcome: turn.outcome!,
      guesses: turn.guesses.slice(-200).map(({ text, correct, accepted, at }) => ({ text: text.slice(0, 60), correct, accepted, at })),
      calls: turn.calls.map((call) => call.record()),
    } as const;
    if (turn instanceof MuseTurn) return shared;
    const picture = turn.lastPicture;
    const { word, reading } = turn.word!;
    return { ...shared, word, ...(reading && { reading }), ...(picture ? { mime: picture.mime, picture: picture.data } : {}) };
  }

  private async save(): Promise<void> {
    const { turn } = this;
    if (!turn) return;
    this.saving = true;
    this.saveProblem = null;
    this.host.onChange();
    const payload = this.finished(turn);
    try {
      const round = await this.port.finish(payload);
      if (turn !== this.turn) return;
      const picture: RoundPicture = round.id !== turn.roundId ? await this.port.picture(round.id) : {
        mime: payload.mime ?? null,
        data: payload.picture ?? null,
        strokes: turn instanceof MuseTurn ? (turn.picture?.strokes ?? []) : [],
      };
      if (turn !== this.turn) return;
      this.kept.push({ round, picture });
      this.history = [round, ...this.history];
      if (turn instanceof MuseTurn && round.outcome !== "void") {
        const slots = { 정답: round.word, 추측: round.guesses.at(-1)?.text ?? null };
        this.talk.say(round.outcome === "hit" ? "my-hit" : "my-missed", slots);
      }
      this.remark();
    } catch (error) {
      if (turn !== this.turn) return;
      this.saveProblem = messageOf(error);
    }
    this.saving = false;
    this.host.onChange();
  }

}
