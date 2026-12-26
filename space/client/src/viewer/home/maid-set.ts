// @ts-nocheck
import type { ExpressionName } from "../expressions";
import { clamp } from "../math";
import type { ClipManifest, PictureRect } from "./clip-manifest";
import { REST_CLIP } from "./clip-choice";
import { isRecord } from "./storage";

export const MAID_KEY = "muse.home.maid";
export const MAID_SCENES = ["normal", "smile", "shy", "surprised", "sad", "angry", "talk", "blink"] as const;
export type MaidScene = (typeof MAID_SCENES)[number];

export interface MaidClip {
  scene: string;
  revision: string;
  loop: boolean;
  bytes: number;
}

export interface MaidEntry {
  id: string;
  name: string;
  revision: string;
  width: number;
  height: number;
  face: PictureRect;
  source: string | null;
  author: string | null;
  scenes: string[];
  clips?: MaidClip[];
  clipArea?: string;
}

export interface BrokenMaid {
  id: string;
  reason: string;
}

export interface MaidList {
  maids: MaidEntry[];
  broken: BrokenMaid[];
}

export interface MaidSource {
  list(): Promise<MaidList>;
  picture(entry: MaidEntry, scene: MaidScene): Promise<string>;
  clip?(entry: MaidEntry, clip: MaidClip): Promise<Blob>;
}

export interface ChosenMaid {
  id: string;
  name: string;
}

export function parseChosenMaid(value: unknown): ChosenMaid | null {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.name !== "string") return null;
  const { id, name } = value;
  return id && name ? { id, name } : null;
}

const CLIP_FACES: Readonly<Record<string, MaidScene>> = {
  smile: "smile",
  wink: "smile",
  wave: "smile",
  clap: "smile",
  stretch: "smile",
  legswing: "smile",
  pat: "shy",
  ribbon: "shy",
  leanin: "shy",
  flustered: "surprised",
  pout: "angry",
  sleep: "blink",
};

const EXPRESSION_FACES: Readonly<Record<ExpressionName, MaidScene>> = {
  normal: "normal",
  smile: "smile",
  laugh: "smile",
  relieved: "smile",
  wink: "smile",
  angry: "angry",
  tsun: "angry",
  sad: "sad",
  surprised: "surprised",
  shy: "shy",
  nervous: "shy",
  sleep: "blink",
};

export function faceOfClip(clip: string): MaidScene | null {
  return CLIP_FACES[clip] ?? null;
}

export function faceOfExpression(expression: ExpressionName): MaidScene {
  return EXPRESSION_FACES[expression];
}

export function clipOnMaid(clip: string): string {
  return faceOfClip(clip) ? clip : REST_CLIP;
}

function boxAround({ x, y, w, h }: PictureRect, reach: { sides: number; above: number; height: number }): PictureRect {
  const left = clamp(x + w / 2 - w * reach.sides, 0, 1);
  const right = clamp(x + w / 2 + w * reach.sides, 0, 1);
  const top = clamp(y - h * reach.above, 0, 1);
  const bottom = clamp(y - h * reach.above + h * reach.height, 0, 1);
  return { x: left, y: top, w: right - left, h: bottom - top };
}

export const figureAround = (face: PictureRect): PictureRect => boxAround(face, { sides: 2.4, above: 1.1, height: 12 });
export const upperBodyAround = (face: PictureRect): PictureRect => boxAround(face, { sides: 2.2, above: 1.4, height: 5.6 });
export const expressionAround = (face: PictureRect): PictureRect => boxAround(face, { sides: 0.75, above: 0.25, height: 1.5 });
export const mouthAround = ({ x, y, w, h }: PictureRect): PictureRect => ({ x: x + w * 0.16, y: y + h * 0.56, w: w * 0.68, h: h * 0.5 });

const CLIP_AREAS: Readonly<Record<string, (face: PictureRect) => PictureRect>> = {
  figure: (face) => boxAround(face, { sides: 3.2, above: 1.3, height: 9 }),
  upper: upperBodyAround,
  face: (face) => boxAround(face, { sides: 1.05, above: 0.6, height: 2.1 }),
};

export function clipAreaAround(face: PictureRect, area = "figure"): PictureRect {
  const named = CLIP_AREAS[area];
  if (named) return named(face);
  const [x = NaN, y = NaN, w = NaN, h = NaN] = area.split(",").map(Number);
  const fits = Math.min(x, y) >= 0 && Math.min(w, h) > 0 && Math.max(x + w, y + h) <= 1.001;
  return fits ? { x, y, w, h } : CLIP_AREAS.figure(face);
}

export function maidManifest({ width, height, face }: MaidEntry): ClipManifest {
  return {
    width,
    height,
    fps: 24,
    poster: "",
    hitAreas: [{ id: "face", ...face }],
    figure: figureAround(face),
    clips: new Map(),
  };
}

export function withJosa(name: string, afterConsonant: string, afterVowel: string): string {
  const last = name.charCodeAt(name.length - 1);
  if (last < 0xac00 || last > 0xd7a3) return `${name}${afterConsonant}(${afterVowel})`;
  return name + ((last - 0xac00) % 28 === 0 ? afterVowel : afterConsonant);
}
