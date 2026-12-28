// @ts-nocheck
import {
  APPROVALS_PER_GAME,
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
import { MuseCall } from "./muse-call";
import { materialForTurn, museVoidsBefore, type MuseMaterial } from "./muse-material";
import { MuseTurn } from "./muse-turn";
import { MyTurn } from "./my-turn";
import { MY_WORDS, offerWords, planKinds, type WordKind } from "./my-words";
import type { ResultMood, Saying, Situation, Talk } from "./talk";

export type GamePhase = "closed" | "loading" | "start" | "turn" | "turn-end" | "result";

export interface GameHost extends DrawingHost {
  hasInk(): boolean;
  takePicture(): Picture;
  clearPaper(): void;
  prepareMusePicture?(strokes: readonly Stroke[], material: MuseMaterial): Promise<void>;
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
const LEAST_COUNTED = 6;
const HITS_IN_A_ROW = 3;
const MISSES_IN_A_ROW = 2;
const MOODS: readonly { mood: ResultMood; percent: number }[] = [
  { mood: "in-tune", percent: 90 },
  { mood: "well-matched", percent: 70 },
  { mood: "getting-closer", percent: 40 },
];

export const MOOD_NAMES: Readonly<Record<ResultMood, string>> = {
  "in-tune": "이심전심",
  "well-matched": "찰떡 호흡",
  "getting-closer": "알아 가는 사이",
  "silly-studio": "엉뚱한 화실",
  void: "",
};

type Judged = Pick<DrawingRound, "outcome">;

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export const isMyPosition = (position: number): boolean => position % 2 === 1;

export function countHits(rounds: readonly Judged[]): { hits: number; counted: number } {
  const counted = rounds.filter(({ outcome }) => outcome !== "void");
  return { hits: counted.filter(({ outcome }) => outcome === "hit").length, counted: counted.length };
}

export function moodOf(rounds: readonly Judged[]): ResultMood {
  const { hits, counted } = countHits(rounds);
  if (counted < LEAST_COUNTED) return "void";
  return MOODS.find(({ percent }) => hits * 100 >= counted * percent)?.mood ?? "silly-studio";
}

export function remarkAfter(rounds: readonly Judged[]): Situation | null {
  const { hits, counted } = countHits(rounds);
  if (rounds.length === MIDWAY && counted > 0) return hits * 2 >= counted ? "midway-many" : "midway-few";
  const last = rounds.at(-1)?.outcome;
  if (last === undefined || last === "void") return null;
  const outcomes = rounds.map(({ outcome }) => outcome).filter((outcome) => outcome !== "void");
  const inARow = outcomes.length - 1 - outcomes.lastIndexOf(last === "hit" ? "miss" : "hit");
  if (last === "hit") return inARow >= HITS_IN_A_ROW ? "hit-streak" : null;
  return inARow >= MISSES_IN_A_ROW && rounds.length < ROUNDS_PER_GAME ? "miss-streak" : null;
}

const finishedKind = ({ drawer, word, kind }: DrawingRound): WordKind | null =>
  drawer === "muse" ? kind : (MY_WORDS.find((entry) => entry.word === word)?.kind ?? null);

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
  return { least: positions.length, most: positions.length + mine * (MOST_SENDS - 1) };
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
  private gameId = "";
  private kinds: (WordKind | null)[] = [];
  private prepared: PreparedMuse | null = null;
  private approvals = 0;
  private opening = 0;
  private pendingSave: Promise<void> | null = null;
  private linesSaid = 0;
  private unsavedApproval: number | null = null;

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

  async open(): Promise<void> {
    if (this.phase !== "closed") return;
    const opening = ++this.opening;
    this.phase = "loading";
    this.loadProblem = null;
    this.host.onChange();
    try {
      if (this.pendingSave) await this.pendingSave;
      if (opening !== this.opening) return;
      const history = await this.port.rounds();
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
    this.talk.clear();
    this.phase = "closed";
  }

  start(): void {
    const opener = this.phase === "result" ? "play-again" : "game-start";
    this.begin(createId("game"), []);
    this.talk.say(opener);
  }

  quit(): void {
    if (this.phase !== "turn" && this.phase !== "turn-end") return;
    this.close();
    this.host.clearPaper();
    this.talk.say("quit-midway");
    void this.open();
  }

  resume(): void {
    const [first] = this.unfinished;
    if (first) this.begin(first.round.gameId, this.unfinished);
  }

  next(): void {
    if (this.phase !== "turn-end" || this.saving || this.saveProblem !== null) return;
    if (this.kept.length < ROUNDS_PER_GAME) return this.play(this.kept.length + 1);
    this.phase = "result";
    this.turn = null;
    this.sayings = this.talk.result(this.mood);
    this.host.onChange();
  }

  approve(): void {
    const turn = this.myTurn;
    const index = turn?.approvable ?? null;
    if (!turn || index === null) return;
    const wasOver = turn.phase === "done";
    if (wasOver && (this.saving || this.saveProblem !== null)) return;
    this.approvals += 1;
    turn.approve(index);
    if (!wasOver) return;
    this.talk.say("muse-hit", { 정답: turn.word?.word ?? null }, turn.hitLine);
    this.pendingSave = this.keepApproval(turn, index);
  }

  retrySave(): void {
    if (this.saving || this.saveProblem === null) return;
    const turn = this.myTurn;
    this.pendingSave = turn && this.unsavedApproval !== null ? this.keepApproval(turn, this.unsavedApproval) : this.save();
  }

  tick(): void {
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

  private begin(gameId: string, kept: KeptRound[]): void {
    this.gameId = gameId;
    this.kept = [...kept];
    this.unfinished = [];
    this.approvals = kept.flatMap(({ round }) => round.guesses).filter(({ accepted }) => accepted).length;
    this.sayings = [];
    this.saving = false;
    this.prepared?.call.stop();
    this.prepared = null;
    this.unsavedApproval = null;
    const finished = kept.map(({ round }) => finishedKind(round));
    this.kinds = [...finished, ...kindsLeft(planKinds(() => this.host.random()), finished)];
    this.talk.startGame();
    const position = kept.length + 1;
    this.play(position);
    if (isMyPosition(position)) this.prepare(position + 1);
  }

  private play(position: number): void {
    this.position = position;
    this.phase = "turn";
    this.saveProblem = null;
    this.linesSaid = 0;
    this.talk.clear();
    this.host.clearPaper();
    if (isMyPosition(position)) this.playMine();
    else this.playMuse(position);
    this.host.onChange();
  }

  private kindAt(position: number): WordKind | undefined {
    return this.kinds[position - 1] ?? undefined;
  }

  private playMine(): void {
    const { port, host } = this;
    const recent = this.history.filter(({ drawer }) => drawer === "user").slice(0, RECENT_WORDS).map(({ word }) => word);
    const turn: MyTurn = new MyTurn(port, {
      now: () => host.now(),
      sleep: (ms) => host.sleep(ms),
      random: () => host.random(),
      usage: () => host.usage(),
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
    }, createId("round"), offerWords(recent, () => host.random(), this.kindAt(this.position)), APPROVALS_PER_GAME - this.approvals);
    this.turn = turn;
  }

  private playMuse(position: number): void {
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
      onChange: () => host.onChange(),
      onEvent: (event) => {
        if (turn !== this.turn) return;
        if (event.kind === "waiting") this.talk.say("brush-wait");
        else if (event.kind === "began") {
          this.talk.say(position === ROUNDS_PER_GAME ? "last-turn" : "brush-up");
          this.prepare(position + 2);
        }
        else if (event.kind === "wrong") this.talk.say(event.near ? "my-near" : "my-wrong");
        else this.finishTurn();
      },
    }, prepared.roundId, prepared.call);
    prepared.turn = turn;
    this.turn = turn;
    turn.start();
  }

  private prepare(position: number): void {
    if (position > ROUNDS_PER_GAME || isMyPosition(position) || this.prepared?.position === position) return;
    const roundId = createId("round");
    const taskId = createId("task");
    const kind = this.kindAt(position);
    const prepared: PreparedMuse = {
      position,
      roundId,
      turn: null,
      call: new MuseCall(
        this.port,
        this.host,
        { taskId, kind: "pictures", sequence: 1 },
        () => this.port.askPictures({ taskId, roundId, count: 1, ...(kind ? { kinds: [kind] } : {}) }),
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
    if (turn.outcome === "void") this.talk.say("skipped");
    else if (turn instanceof MyTurn) this.sayMyEnd(turn);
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
    return { ...shared, word: turn.word!.word, ...(picture ? { mime: picture.mime, picture: picture.data } : {}) };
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

  private async keepApproval(turn: MyTurn, index: number): Promise<void> {
    const kept = this.kept.find(({ round }) => round.id === turn.roundId);
    if (!kept) return;
    this.saving = true;
    this.saveProblem = null;
    this.unsavedApproval = index;
    this.host.onChange();
    let problem: string | null = null;
    try {
      kept.round = await this.port.accept(turn.roundId, index);
    } catch (error) {
      problem = messageOf(error);
    }
    if (turn !== this.turn) return;
    if (problem === null) {
      this.unsavedApproval = null;
      this.remark();
    }
    this.saveProblem = problem;
    this.saving = false;
    this.host.onChange();
  }
}
