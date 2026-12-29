// @ts-nocheck
import type { WordHint, WordKind } from "./my-words";
import type { Texts } from "./texts";
import type { Language } from "./word-hints";

export const ROUNDS_PER_GAME = 10;
export const DRAW_SECONDS = 60;
export const FIRST_SEND_SECONDS = 30;
export const CHOOSE_SECONDS = 10;
export const LETTER_SECONDS = 15;
export const HINT_RETRY_MS = 2_000;
export const ERASE_SECONDS = 15;
export const DIRECT_GUESS_MS = 20_000;
export const DIRECT_PICTURE_MS = 50_000;
export const AGENT_WAIT_MS = 60_000;
export const AUTO_ATTEMPTS = 3;
export const MAX_ATTEMPTS = 9;
export const NO_INFERENCE = "unavailable: 이 스페이스에서 바로 물을 수 없어요.";
export const NO_INFERENCE_PROBLEMS: Readonly<Record<Language, string>> = {
  ko: NO_INFERENCE,
  en: "unavailable: Muse can't be asked directly in this Space.",
  ja: "unavailable: このスペースでは直接たずねられません。",
};
export const MOST_SENDS = 2;
export const PAPER = 100;

const SHORTEST_REVEAL = { strokes: 12, seconds: 8 };
const LONGEST_REVEAL = { strokes: 32, seconds: 12 };

export function revealSeconds(strokeCount: number): number {
  const along = (strokeCount - SHORTEST_REVEAL.strokes) / (LONGEST_REVEAL.strokes - SHORTEST_REVEAL.strokes);
  return SHORTEST_REVEAL.seconds + (LONGEST_REVEAL.seconds - SHORTEST_REVEAL.seconds) * Math.min(1, Math.max(0, along));
}

export const PALETTE = [
  { name: "black", label: "검정", color: "#25304a" },
  { name: "gray", label: "회색", color: "#8d95a5" },
  { name: "white", label: "흰색", color: "#ffffff" },
  { name: "red", label: "빨강", color: "#d0384a" },
  { name: "orange", label: "주황", color: "#ee8534" },
  { name: "yellow", label: "노랑", color: "#f4c430" },
  { name: "green", label: "초록", color: "#3f9a5f" },
  { name: "sky", label: "하늘색", color: "#8fcdef" },
  { name: "blue", label: "파랑", color: "#2f6fd0" },
  { name: "purple", label: "보라", color: "#8a5fc4" },
  { name: "pink", label: "분홍", color: "#f39cb6" },
  { name: "skin", label: "피부색", color: "#f8d5b8" },
  { name: "brown", label: "갈색", color: "#8a5a34" },
] as const;

export type ColorName = (typeof PALETTE)[number]["name"];
export type Drawer = "user" | "muse";
export type Outcome = "hit" | "miss" | "void";
export type GuessRoute = "agent" | "inference";
export type TaskKind = "guess" | "pictures";
export type HintStep = "letter" | "initials";

export interface PaintedStroke {
  points: readonly number[];
  color?: string | null;
  width?: number | null;
  fill?: string | null;
}

export type Stroke = readonly number[] | PaintedStroke;

const isPlainStroke = (stroke: Stroke): stroke is readonly number[] => Array.isArray(stroke);

export const paintedStroke = (stroke: Stroke): PaintedStroke => (isPlainStroke(stroke) ? { points: stroke } : stroke);

export const pointsOfStroke = (stroke: Stroke): readonly number[] => paintedStroke(stroke).points;

export interface Picture {
  mime: "image/png" | "image/jpeg";
  data: string;
  preview?: string;
}

export interface MusePicture {
  strokes: Stroke[];
  lines: string[];
  word: string | null;
  hint: WordHint | null;
  initials?: string | null;
}

export interface DrawingTask {
  id: string;
  kind: TaskKind;
  route: GuessRoute;
  status: "waiting" | "answered" | "failed" | "closed" | "missing";
  attempt: number;
  guess: string | null;
  line: string | null;
  hitLine: string | null;
  sawWriting: boolean;
  pictures: MusePicture[];
  problem: string | null;
  askedAt: number | null;
  openedAt: number | null;
  answeredAt: number | null;
}

export interface GuessRecord {
  text: string;
  correct: boolean;
  accepted: boolean;
  at: number;
}

export interface TurnGuess extends GuessRecord {
  near: boolean;
}

export interface Verdict {
  correct: boolean;
  near: boolean;
}

export interface CallAttempt {
  attempt: number;
  route: GuessRoute;
  status: "answered" | "failed" | "timeout" | "stopped";
  ms: number;
  problem: string | null;
  lateMs?: number;
}

export interface CallRecord {
  kind: TaskKind;
  route: GuessRoute;
  sequence: number;
  attempts: number;
  stages?: CallAttempt[];
  status: "answered" | "failed" | "timeout" | "stopped";
  ms: number;
  openedMs: number | null;
  answer: string;
  problem: string | null;
  usedBefore: number | null;
  usedBeforeAt: number | null;
  usedAfter: number | null;
  usedAfterAt: number | null;
}

export interface DrawingRound {
  id: string;
  gameId: string;
  position: number;
  drawer: Drawer;
  word: string;
  kind: WordKind | null;
  outcome: Outcome;
  pictureSize: number;
  guesses: GuessRecord[];
  calls: CallRecord[];
  finishedAt: number;
}

export interface FinishedTurn {
  roundId: string;
  gameId: string;
  position: number;
  drawer: Drawer;
  outcome: Outcome;
  word?: string;
  reading?: string;
  mime?: Picture["mime"];
  picture?: string;
  guesses: GuessRecord[];
  calls: CallRecord[];
}

export interface RoundPicture {
  mime: string | null;
  data: string | null;
  strokes: Stroke[];
}

export interface RoomDrawing {
  askGuess(args: { language?: Language; taskId: string; roundId: string; sequence: number; attempt?: number; route?: GuessRoute; hint?: WordHint; initials?: string; nearGuess?: string; preview?: string; mime: Picture["mime"]; picture: string }): Promise<DrawingTask>;
  askPictures(args: { language?: Language; taskId: string; roundId: string; count: number; attempt?: number; route?: GuessRoute; kinds?: WordKind[]; wordList?: "new" }): Promise<DrawingTask>;
  askAgain(args: { taskId: string; attempt: number; route?: GuessRoute }): Promise<DrawingTask>;
  read(taskId: string): Promise<DrawingTask>;
  answer(taskId: string, text: string): Promise<Verdict>;
  letters(taskId: string, step: HintStep): Promise<string>;
  finish(turn: FinishedTurn): Promise<DrawingRound>;
  cancel(taskIds: string[]): Promise<void>;
  rounds(): Promise<DrawingRound[]>;
  picture(roundId: string): Promise<RoundPicture>;
}

export interface UsageMark {
  used: number;
  readAt: number;
}

export interface DrawingHost {
  now(): number;
  sleep(ms: number): Promise<void>;
  random(): number;
  usage(): UsageMark | null;
  texts?: Texts;
}

export function createId(prefix: "task" | "round" | "test" | "game"): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return `${prefix}-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

export const createGameId = (language: Language): string =>
  language === "ko" ? createId("game") : createId("game").replace("-", `-${language}`);
