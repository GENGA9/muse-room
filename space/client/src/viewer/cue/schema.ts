// @ts-nocheck
import { EXPRESSION_NAMES, type ExpressionName } from "../expressions";
import { isHomeAppId } from "../home/app-id";
import { MOTION_NAMES, type MotionName } from "../motions";
import { isParameterId } from "../parameters";

export const DEFAULT_HOLD_SECONDS = 5;
export const MAX_CUE_TEXT_LENGTH = 500;

export interface Cue {
  id: string;
  expression: ExpressionName;
  motion: MotionName | null;
  params: Record<string, number>;
  holdSec: number | null;
  glasses: boolean | null;
  audio: string | null;
  text: string | null;
  display: string | null;
  window?: { open: string };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseHold(value: unknown): number | null {
  if (value === null) return null;
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : DEFAULT_HOLD_SECONDS;
}

function parseAudio(value: unknown, baseUrl: string): string | null {
  if (typeof value !== "string" || value === "" || !URL.canParse(value, baseUrl)) return null;
  return new URL(value, baseUrl).href;
}

function parseText(value: unknown): string | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  return [...value.trim()].slice(0, MAX_CUE_TEXT_LENGTH).join("");
}

export function parseCue(value: unknown, baseUrl: string): Cue | null {
  if (!isRecord(value) || typeof value.id !== "string" || value.id === "") return null;
  const params = isRecord(value.params) ? value.params : {};
  return {
    id: value.id,
    expression: EXPRESSION_NAMES.find((name) => name === value.expression) ?? "normal",
    motion: MOTION_NAMES.find((name) => name === value.motion) ?? null,
    params: Object.fromEntries(
      Object.entries(params).filter(
        (entry): entry is [string, number] => isParameterId(entry[0]) && Number.isFinite(entry[1]),
      ),
    ),
    holdSec: parseHold(value.holdSec),
    glasses: typeof value.glasses === "boolean" ? value.glasses : null,
    audio: parseAudio(value.audio, baseUrl),
    text: parseText(value.text),
    display: parseText(value.display),
    ...(isRecord(value.window) && isHomeAppId(value.window.open) ? { window: { open: value.window.open } } : {}),
  };
}
