import { MUSE_COLORS, PICTURE_LIMITS, type MuseColor } from "./drawing-prompt";

export interface MuseStroke {
  points: number[];
  color?: MuseColor;
  width?: number;
  fill?: MuseColor;
}

export interface ShownStroke {
  points: number[];
  color: string | null;
  width: number | null;
  fill: string | null;
}

type KeptStroke = number[] | { points: number[]; color?: string | null; width?: number | null; fill?: string | null };

export interface PictureTexts {
  strokeName(picture: string, number: number): string;
  pointsMissing: string;
  pointsUneven: string;
  pointCount(least: number, most: number, count: number): string;
  outsidePaper(size: number): string;
  unknownColor(value: string, colors: string): string;
  strokeShape: string;
  widthRange(thinnest: number, thickest: number): string;
  fillPoints(least: number): string;
  strokeTooShort: string;
  tooManyPoints(most: number, total: number): string;
  nothingSeen: string;
  tooSmall: string;
  linesTooShort: string;
  strokeCount(least: number, most: number, count: number): string;
}

export const KOREAN_PICTURE_TEXTS: PictureTexts = {
  strokeName: (picture, number) => `${picture}의 획 ${number}`,
  pointsMissing: "points에 [x1, y1, x2, y2, ...] 숫자 배열이 있어야 합니다.",
  pointsUneven: "x와 y가 짝이 맞지 않습니다.",
  pointCount: (least, most, count) => `점은 ${least}~${most}개여야 합니다(지금 ${count}개).`,
  outsidePaper: (size) => `좌표는 0~${size} 사이여야 합니다.`,
  unknownColor: (value, colors) => `${value}은(는) 없는 색입니다. 쓸 수 있는 색: ${colors}.`,
  strokeShape: '{ "points": [...], "color": "...", "width": 2, "fill": "..." } 모양이어야 합니다.',
  widthRange: (thinnest, thickest) => `width는 ${thinnest}~${thickest} 사이의 숫자여야 합니다.`,
  fillPoints: (least) => `fill로 칠할 면은 점이 ${least}개 이상이어야 합니다.`,
  strokeTooShort: "획이 너무 짧습니다.",
  tooManyPoints: (most, total) => `점은 모두 합해 ${most}개 이하여야 합니다(지금 ${total}개). 덜 중요한 획을 빼거나 점을 줄이세요.`,
  nothingSeen: "흰 종이에 보이는 색이 없습니다.",
  tooSmall: "그림이 너무 작습니다. 종이 가운데에 크게 그리세요.",
  linesTooShort: "선이 너무 짧습니다. 윤곽을 더 그리세요.",
  strokeCount: (least, most, count) => `획은 ${least}~${most}개여야 합니다(지금 ${count}개).`,
};

const NO_INK: MuseColor = "white";
const STROKE_KEYS = ["points", "color", "width", "fill"];

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isMuseColor = (value: unknown): value is MuseColor => (MUSE_COLORS as readonly unknown[]).includes(value);
const rounded = (value: number): number => Math.round(value * 10) / 10;

export function shownStroke(kept: KeptStroke): ShownStroke {
  const { points, color = null, width = null, fill = null } = Array.isArray(kept) ? { points: kept } : kept;
  return { points, color, width, fill };
}

function strokeLength({ points }: MuseStroke): number {
  let length = 0;
  for (let at = 2; at + 1 < points.length; at += 2) length += Math.hypot(points[at]! - points[at - 2]!, points[at + 1]! - points[at - 1]!);
  return length;
}

const isSeen = ({ color, fill }: MuseStroke): boolean => color !== NO_INK || (fill !== undefined && fill !== NO_INK);

function pointProblems(points: unknown, name: string, texts: PictureTexts): string[] {
  const { minPoints, maxPoints, size } = PICTURE_LIMITS;
  if (!Array.isArray(points)) return [`${name}: ${texts.pointsMissing}`];
  if (points.length % 2 !== 0) return [`${name}: ${texts.pointsUneven}`];
  const count = points.length / 2;
  if (count < minPoints || count > maxPoints) return [`${name}: ${texts.pointCount(minPoints, maxPoints, count)}`];
  const isOnPaper = (value: unknown): boolean => typeof value === "number" && value >= 0 && value <= size;
  return points.every(isOnPaper) ? [] : [`${name}: ${texts.outsidePaper(size)}`];
}

function colorProblems(value: unknown, name: string, texts: PictureTexts): string[] {
  return value === undefined || isMuseColor(value) ? [] : [`${name} ${texts.unknownColor(JSON.stringify(value), MUSE_COLORS.join(", "))}`];
}

function readStroke(given: unknown, name: string, texts: PictureTexts): { stroke: MuseStroke | null; problems: string[] } {
  const { thinnest, thickest, minFillPoints, shortestStroke } = PICTURE_LIMITS;
  const raw = Array.isArray(given) ? { points: given } : given;
  if (!isRecord(raw)) return { stroke: null, problems: [`${name}: ${texts.strokeShape}`] };
  const { points, color, width, fill } = Object.fromEntries(STROKE_KEYS.map((key) => [key, raw[key] ?? undefined]));
  const problems = [...pointProblems(points, name, texts), ...colorProblems(color, `${name}: color`, texts), ...colorProblems(fill, `${name}: fill`, texts)];
  if (width !== undefined && !(typeof width === "number" && width >= thinnest && width <= thickest)) problems.push(`${name}: ${texts.widthRange(thinnest, thickest)}`);
  if (problems.length) return { stroke: null, problems };
  const stroke: MuseStroke = {
    points: (points as number[]).map(rounded),
    ...(color === undefined ? {} : { color: color as MuseColor }),
    ...(width === undefined ? {} : { width: rounded(width as number) }),
    ...(fill === undefined ? {} : { fill: fill as MuseColor }),
  };
  if (stroke.fill !== undefined && stroke.points.length < minFillPoints * 2) problems.push(`${name}: ${texts.fillPoints(minFillPoints)}`);
  if (strokeLength(stroke) < shortestStroke) problems.push(`${name}: ${texts.strokeTooShort}`);
  return { stroke, problems };
}

function wholeProblems(strokes: readonly MuseStroke[], name: string, texts: PictureTexts): string[] {
  const { maxTotalPoints, shortestPicture, smallestSpan } = PICTURE_LIMITS;
  const total = strokes.reduce((sum, { points }) => sum + points.length / 2, 0);
  if (total > maxTotalPoints) return [`${name}: ${texts.tooManyPoints(maxTotalPoints, total)}`];
  const seen = strokes.filter(isSeen);
  if (seen.length === 0) return [`${name}: ${texts.nothingSeen}`];
  const xs = seen.flatMap(({ points }) => points.filter((_, at) => at % 2 === 0));
  const ys = seen.flatMap(({ points }) => points.filter((_, at) => at % 2 === 1));
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  if (span < smallestSpan) return [`${name}: ${texts.tooSmall}`];
  const length = seen.reduce((sum, stroke) => sum + strokeLength(stroke), 0);
  return length < shortestPicture ? [`${name}: ${texts.linesTooShort}`] : [];
}

export function readPicture(given: readonly unknown[], name = "그림", texts: PictureTexts = KOREAN_PICTURE_TEXTS): { strokes: MuseStroke[]; problems: string[] } {
  const { minStrokes, maxStrokes } = PICTURE_LIMITS;
  if (given.length < minStrokes || given.length > maxStrokes) {
    return { strokes: [], problems: [`${name}: ${texts.strokeCount(minStrokes, maxStrokes, given.length)}`] };
  }
  const read = given.map((stroke, index) => readStroke(stroke, texts.strokeName(name, index + 1), texts));
  const problems = read.flatMap((stroke) => stroke.problems);
  const strokes = read.flatMap(({ stroke }) => (stroke ? [stroke] : []));
  return { strokes, problems: problems.length ? problems : wholeProblems(strokes, name, texts) };
}
