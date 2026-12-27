// @ts-nocheck
export const ROUNDS_PER_GAME = 2;
export const DRAW_SECONDS = 60;
export const FIRST_SEND_SECONDS = 30;
export const CHOOSE_SECONDS = 10;
export const REVEAL_SECONDS = 20;
export const LETTER_HINT_SECONDS = 20;
export const ERASE_SECONDS = 15;
export const LATE_AFTER_MS = 60_000;
export const MOST_SENDS = 2;
export const APPROVALS_PER_GAME = 2;
export const PAPER = 100;

export type Drawer = "user" | "muse";
export type Outcome = "hit" | "miss" | "void";
export type GuessRoute = "agent" | "inference";
export type TaskKind = "guess" | "pictures";
export type Stroke = readonly number[];

export interface Picture {
  mime: "image/png" | "image/jpeg";
  data: string;
}

export interface MusePicture {
  strokes: number[][];
  lines: string[];
  letters: number;
  word: string | null;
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

export interface CallRecord {
  kind: TaskKind;
  route: GuessRoute;
  sequence: number;
  attempts: number;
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
  mime?: Picture["mime"];
  picture?: string;
  guesses: GuessRecord[];
  calls: CallRecord[];
}

export interface RoundPicture {
  mime: string | null;
  data: string | null;
  strokes: number[][];
}

export interface RoomDrawing {
  askGuess(args: { taskId: string; roundId: string; sequence: number; route?: GuessRoute; mime: Picture["mime"]; picture: string }): Promise<DrawingTask>;
  askPictures(args: { taskId: string; roundId: string; count: number }): Promise<DrawingTask>;
  askAgain(args: { taskId: string; attempt: number }): Promise<DrawingTask>;
  read(taskId: string): Promise<DrawingTask>;
  answer(taskId: string, text: string): Promise<boolean>;
  finish(turn: FinishedTurn): Promise<DrawingRound>;
  accept(roundId: string, index: number): Promise<DrawingRound>;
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
}

export function createId(prefix: "task" | "round" | "test" | "game"): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return `${prefix}-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}
