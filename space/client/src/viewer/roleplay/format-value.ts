// @ts-nocheck
import type { Stat, StatChange } from "./contract";

const LABEL_KEYS = ["name", "title", "label"] as const;
const COUNT_KEYS = ["count", "qty", "amount", "quantity"] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function formatJsonObject(obj: Record<string, unknown>): string {
  const entries = Object.entries(obj);
  if (entries.length === 0) return "없음";
  const labelKey = LABEL_KEYS.find((key) => typeof obj[key] === "string" && (obj[key] as string).trim() !== "");
  if (labelKey) {
    const label = String(obj[labelKey]).trim();
    const rest = entries.filter(([key]) => key !== labelKey);
    if (rest.length === 0) return label;
    if (rest.length === 1) {
      const [restKey, restVal] = rest[0]!;
      if (COUNT_KEYS.some((key) => key === restKey) && typeof restVal === "number") {
        return `${label} ×${restVal}`;
      }
    }
    return `${label} (${rest.map(([key, val]) => `${key}: ${formatJsonValue(val)}`).join(", ")})`;
  }
  return entries.map(([key, val]) => `${key}: ${formatJsonValue(val)}`).join(", ");
}

function formatJsonValue(value: unknown): string {
  if (value === null || value === undefined) return "없음";
  if (typeof value === "boolean") return value ? "켜짐" : "꺼짐";
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  if (Array.isArray(value)) {
    if (value.length === 0) return "없음";
    return value.map((item) => formatJsonValue(item)).join(", ");
  }
  if (isPlainObject(value)) return formatJsonObject(value);
  return String(value);
}

export function formatStatValue(raw: string, kind?: Stat["kind"]): string {
  const trimmed = raw.trim();
  if (kind === "flag" || (kind === undefined && (trimmed === "true" || trimmed === "false"))) {
    if (trimmed === "true") return "켜짐";
    if (trimmed === "false") return "꺼짐";
  }
  if (kind === "list" || trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed) || isPlainObject(parsed) || typeof parsed === "boolean") {
        return formatJsonValue(parsed);
      }
    } catch {
    }
  }
  return raw;
}

export function formatListItem(entry: string): string {
  const trimmed = entry.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      return formatJsonValue(JSON.parse(trimmed));
    } catch {
    }
  }
  return entry;
}

export function formatChangeText(change: StatChange, kind?: Stat["kind"]): string {
  return `${change.name} ${formatStatValue(change.from, kind)} → ${formatStatValue(change.to, kind)}`;
}
