// @ts-nocheck
import { ROUNDS_PER_GAME, type DrawingRound } from "./contract";
import { isSameAnswer } from "./judge";
import type { ResultMood } from "./talk";
import { languageOfGame } from "./word-hints";

type Judged = Pick<DrawingRound, "outcome">;

export interface GameScore {
  gameId: string;
  hits: number;
  mood: ResultMood;
  finishedAt: number;
}

export interface Standing {
  kind: "first" | "new-record" | "below-best";
  best: GameScore;
  previous: GameScore | null;
}

const LEAST_COUNTED = 6;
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

const hitByExactAnswer = ({ gameId, word, guesses }: DrawingRound): boolean =>
  guesses.some(({ text, correct, accepted }) => correct && !accepted && (languageOfGame(gameId) !== "ko" || isSameAnswer({ word, accept: [] }, text)));

const followsTodaysRules = (round: DrawingRound): boolean =>
  (round.drawer === "user") === isMyPosition(round.position) && (round.outcome !== "hit" || hitByExactAnswer(round));

export function scoreOfGame(rounds: readonly DrawingRound[]): GameScore | null {
  const [first] = rounds;
  if (!first || rounds.length !== ROUNDS_PER_GAME) return null;
  const positions = new Set(rounds.map(({ position }) => position));
  const isWhole = rounds.every((_, index) => positions.has(index + 1));
  if (!isWhole || !rounds.every(followsTodaysRules)) return null;
  return {
    gameId: first.gameId,
    hits: countHits(rounds).hits,
    mood: moodOf(rounds),
    finishedAt: Math.max(...rounds.map(({ finishedAt }) => finishedAt)),
  };
}

export function bestGame(rounds: readonly DrawingRound[]): GameScore | null {
  const games = new Map<string, DrawingRound[]>();
  for (const round of rounds) {
    const game = games.get(round.gameId);
    if (game) game.push(round);
    else games.set(round.gameId, [round]);
  }
  return Array.from(games.values(), scoreOfGame)
    .filter((score) => score !== null)
    .sort((left, right) => right.hits - left.hits || left.finishedAt - right.finishedAt)[0] ?? null;
}

export function standingOf(played: readonly DrawingRound[], history: readonly DrawingRound[]): Standing | null {
  const score = scoreOfGame(played);
  if (!score) return null;
  const previous = bestGame(history.filter(({ gameId }) => gameId !== score.gameId));
  if (!previous) return { kind: "first", best: score, previous };
  return score.hits > previous.hits ? { kind: "new-record", best: score, previous } : { kind: "below-best", best: previous, previous };
}
