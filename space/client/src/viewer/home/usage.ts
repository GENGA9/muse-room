// @ts-nocheck
import { isRecord } from "./storage";

export interface UsageNote {
  percent: number;
  at: number;
}

export function parsePercent(input: string): number | null {
  if (!/^\d{1,3}$/.test(input.trim())) return null;
  const percent = Number(input);
  return percent <= 100 ? percent : null;
}

export function parseUsage(stored: unknown): UsageNote | null {
  if (!isRecord(stored)) return null;
  const { percent, at } = stored;
  if (typeof percent !== "number" || !(percent >= 0 && percent <= 100)) return null;
  return typeof at === "number" && Number.isFinite(at) ? { percent, at } : null;
}
