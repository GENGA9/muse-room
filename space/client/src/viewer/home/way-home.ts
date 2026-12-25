// @ts-nocheck
import { isLost, looksAlike } from "./pose-change";
import { differenceOf, halve, leftoverWithin, measureFlow, type SampleArea, type Shade } from "./pose-flow";

const COARSE_HALVINGS = 3;
const STILL_SPEED = 0.6;
const LONGEST_WAY_STEPS = 20;
const AS_CLOSE = 0.8;
const COVERED_FACE_LEFTOVER = 26;
const HURRIED = { shortestMs: 100, msPerStep: 6.5 };
const UNHURRIED = { shortestMs: 220, msPerStep: 20 };
const HEAD_START_MS = 8;
const FACE_DUE_MS = 45;
const QUICKEST_FACE_MS = 16;

export interface WaySurvey {
  coarse: Shade[];
  resting: boolean[];
  isLost(step: number): boolean | Promise<boolean>;
}

export interface WayPlan {
  start: number;
  home: number;
  entries: (number | null)[];
}

export function coarseOf(shade: Shade): Shade {
  let coarse = shade;
  for (let halving = 0; halving < COARSE_HALVINGS; halving++) coarse = halve(coarse);
  return coarse;
}

export const isResting = (shade: Shade, home: Shade): boolean => looksAlike(differenceOf(shade, home));

export const isTooFar = (shade: Shade, home: Shade): boolean => isLost(measureFlow(shade, home));

export async function planWay({ coarse, resting, isLost }: WaySurvey): Promise<WayPlan | null> {
  let lastLost = coarse.length - 1;
  while (lastLost >= 0 && (resting[lastLost] || !(await isLost(lastLost)))) lastLost--;
  const home = resting.indexOf(true, lastLost + 1);
  if (lastLost < 0 || home < 0) return null;
  const isStill = (step: number) => step < 1 || differenceOf(coarse[step], coarse[step - 1]) < STILL_SPEED;
  const earliest = Math.max(home - LONGEST_WAY_STEPS, 0);
  let start = lastLost;
  while (start > earliest && !(isStill(start) && isStill(start - 1))) start--;
  return { start, home, entries: resting.map((rests, step) => (rests ? null : findEntry(coarse, step, start, home))) };
}

function findEntry(coarse: readonly Shade[], step: number, start: number, home: number): number | null {
  if (step >= start) return step < home ? step : null;
  const distances = coarse.slice(start, home + 1).map((other) => differenceOf(coarse[step], other));
  const least = Math.min(...distances);
  let entry = distances.indexOf(least);
  while (distances[entry + 1] <= least + AS_CLOSE) entry++;
  return start + entry < home ? start + entry : null;
}

export const coversFace = (face: SampleArea, moves: Float32Array, shade: Shade, home: Shade): boolean =>
  leftoverWithin(face, moves, shade, home) > COVERED_FACE_LEFTOVER;

export interface WayTrip {
  entry: number;
  home: number;
  faceClearFrom: number;
}

const passesFace = ({ entry, faceClearFrom }: WayTrip): boolean => faceClearFrom > entry;

function tripDuration(trip: WayTrip): number {
  const { shortestMs, msPerStep } = passesFace(trip) ? HURRIED : UNHURRIED;
  return shortestMs + (trip.home - trip.entry) * msPerStep;
}

export function stepOnWay(trip: WayTrip, elapsedMs: number): number {
  const left = 1 - Math.min(Math.max((elapsedMs + HEAD_START_MS) / tripDuration(trip), 0), 1);
  return trip.home - (trip.home - trip.entry) * left ** 3;
}

export function msUntilFaceClear(trip: WayTrip): number {
  if (!passesFace(trip)) return 0;
  const share = (trip.faceClearFrom - trip.entry) / (trip.home - trip.entry);
  return Math.max(tripDuration(trip) * (1 - Math.cbrt(1 - share)) - HEAD_START_MS, 0);
}

export const faceBlendMs = (faceClearMs: number): number => Math.max(FACE_DUE_MS - faceClearMs, QUICKEST_FACE_MS);
