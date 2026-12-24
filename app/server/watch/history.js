import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { AppError } from "../home-apps.js";
import { shorten } from "./content.js";
import { isId } from "./settings.js";

export const HISTORY_LIMIT = 50;
const KNOWN_LIMIT = 2000;
const MINUTE = 60_000;

function feedKey(key) {
  return createHash("sha256").update(key).digest().subarray(0, 12).toString("base64url");
}

export function sample(value, at) {
  if (!value.entries) return { value, at };
  return { value: { display: value.display, keys: value.entries.map(({ key }) => feedKey(key)) }, at };
}

export function progress(item, stored) {
  if (stored?.generation === item.generation) return stored;
  const { seed, generation } = item;
  return {
    generation, value: seed.value, previous: null, known: seed.value.keys ?? [],
    lastCheck: seed.at, lastChange: null, failures: 0, retryAt: 0, error: "", events: stored?.events ?? [],
  };
}

function changes(item, previous, value, known) {
  if (item.kind === "feed") {
    const seen = new Set(known);
    return value.entries.filter(({ key }) => !seen.has(feedKey(key))).map(({ title }) => ({ previous: null, current: title }));
  }
  let changed;
  if (item.kind === "stock") changed = !previous.inStock && value.inStock;
  else if (item.kind === "price") {
    changed = previous.number !== value.number || previous.currency !== value.currency;
    if (item.target !== null) changed &&= previous.number > item.target && value.number <= item.target;
  } else changed = previous.key !== value.key;
  return changed ? [{ previous: previous.display, current: value.display }] : [];
}

export function success(item, previous, value, at, sequence) {
  const next = sample(value, at).value;
  const fresh = changes(item, previous.value, value, previous.known).slice(0, HISTORY_LIMIT);
  const changedValue = item.kind === "feed" ? fresh.length > 0 : item.kind === "price"
    ? previous.value.number !== next.number || previous.value.currency !== next.currency
    : item.kind === "stock" ? previous.value.inStock !== next.inStock : previous.value.key !== next.key;
  const events = fresh.map((event, index) => ({
    ...event, id: randomUUID(), seq: sequence + fresh.length - index, at, notified: false,
  }));
  const known = next.keys ? [...new Set([...next.keys, ...previous.known])].slice(0, KNOWN_LIMIT) : previous.known;
  return {
    sequence: sequence + fresh.length,
    state: {
      ...previous, value: item.kind === "feed" && !fresh.length ? previous.value : next, known,
      previous: changedValue ? previous.value.display : previous.previous, lastChange: changedValue ? at : previous.lastChange,
      lastCheck: at, failures: 0, retryAt: 0, error: "", events: [...events, ...previous.events].slice(0, HISTORY_LIMIT),
    },
  };
}

export function failure(item, previous, error, at) {
  const failures = previous.failures + 1;
  const delay = Math.min(7 * 24 * 60 * MINUTE, item.interval * MINUTE * 2 ** Math.min(failures, 8));
  return {
    ...previous, lastCheck: at, failures, error: shorten(error.message),
    retryAt: Math.max(at + delay, error.details?.retryAt ?? 0),
  };
}

function validProgress(entry, total) {
  return isId(entry?.generation) && typeof entry.value?.display === "string" &&
    [entry.lastCheck, entry.retryAt, entry.failures].every(Number.isFinite) &&
    (entry.lastChange === null || Number.isFinite(entry.lastChange)) &&
    (entry.previous === null || typeof entry.previous === "string") && typeof entry.error === "string" &&
    Array.isArray(entry.known) && entry.known.length <= KNOWN_LIMIT && entry.known.every((key) => typeof key === "string") &&
    Array.isArray(entry.events) && entry.events.length <= HISTORY_LIMIT && entry.events.every((event) =>
      isId(event?.id) && Number.isSafeInteger(event.seq) && event.seq > 0 && event.seq <= total &&
      Number.isFinite(event.at) && typeof event.current === "string" &&
      (event.previous === null || typeof event.previous === "string") && typeof event.notified === "boolean");
}

function load(file) {
  let content;
  try {
    content = readFileSync(file);
  } catch (error) {
    if (error.code === "ENOENT") return { version: 0, sequence: 0, seen: 0, items: {} };
    throw error;
  }
  try {
    if (content.length > 12 * 1024 * 1024) throw new Error();
    const state = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(content));
    const { version, sequence, seen, items } = state;
    if (![version, sequence, seen].every((count) => Number.isSafeInteger(count) && count >= 0) || seen > sequence ||
        !items || Array.isArray(items) || typeof items !== "object" ||
        Object.keys(items).length > 100 || !Object.entries(items).every(([id, entry]) => isId(id) && validProgress(entry, sequence))) {
      throw new Error();
    }
    return state;
  } catch {
    throw new AppError(500, "확인 기록을 읽을 수 없습니다. 원본을 보존했습니다.");
  }
}

export function createHistory(file) {
  let state;
  return {
    read() {
      return state ??= load(file);
    },
    save(next) {
      const versioned = { ...next, version: next.version + 1 };
      const temporary = file + "." + randomUUID() + ".tmp";
      mkdirSync(dirname(file), { recursive: true });
      try {
        writeFileSync(temporary, JSON.stringify(versioned), { flag: "wx" });
        renameSync(temporary, file);
        state = versioned;
      } finally {
        rmSync(temporary, { force: true });
      }
    },
  };
}

export function acknowledge(state, through) {
  if (!Number.isSafeInteger(through) || through < 0 || through > state.sequence) {
    throw new AppError(400, "확인할 변화 번호가 올바르지 않습니다.");
  }
  return through <= state.seen ? state : { ...state, seen: through };
}

export function claim(state, items) {
  const byId = {};
  const notices = [];
  for (const { id, name } of items) {
    const entry = state.items[id];
    if (!entry) continue;
    const events = entry.events.map((event) => {
      if (event.notified || notices.length === 50) return event;
      notices.push({ id: event.id, name, current: event.current });
      return { ...event, notified: true };
    });
    byId[id] = { ...entry, events };
  }
  return { next: notices.length ? { ...state, items: { ...state.items, ...byId } } : state, notices };
}
