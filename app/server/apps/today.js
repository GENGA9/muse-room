import { randomUUID } from "node:crypto";
import { AppError } from "../home-apps.js";

const MAX_SCHEDULES = 100;
const MAX_MAIL = 50;
const MAX_MANUAL = 2000;
const TITLE_LIMIT = 240;
const TEXT_LIMIT = 800;
const URL_LIMIT = 2048;

function requireValue(valid, field) {
  if (!valid) throw new AppError(400, `${field} 값이 올바르지 않습니다.`);
}

function record(value, field) {
  requireValue(value && typeof value === "object" && !Array.isArray(value), field);
  return value;
}

function text(value, limit, field, allowEmpty = false) {
  requireValue(typeof value === "string" && value.length <= limit && (allowEmpty || value.trim() !== ""), field);
  return value.trim();
}

function date(value) {
  requireValue(typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value), "date");
  const parsed = new Date(value);
  requireValue(Number.isFinite(+parsed) && parsed.toISOString().startsWith(value), "date");
  return value;
}

function schedule(value) {
  const { title, time = "" } = record(value, "schedule");
  requireValue(typeof time === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$|^$/.test(time), "time");
  return { title: text(title, TITLE_LIMIT, "title"), time };
}

function mail(value) {
  const { title, summary = "", url = null } = record(value, "mail");
  if (url !== null) {
    text(url, URL_LIMIT, "url");
    requireValue(URL.canParse(url) && ["http:", "https:"].includes(new URL(url).protocol), "url");
  }
  return { title: text(title, TITLE_LIMIT, "title"), summary: text(summary, TEXT_LIMIT, "summary", true), url };
}

function list(value, limit, field) {
  requireValue(Array.isArray(value) && value.length <= limit, field);
  return value;
}

function identifier(id) {
  requireValue(typeof id === "string" && /^[0-9a-f-]{36}$/.test(id), "id");
  return id;
}

function validateSchedules(items, limit, withDate) {
  const ids = new Set();
  for (const item of list(items, limit, "schedules")) {
    schedule(item);
    const id = identifier(item.id);
    requireValue(!ids.has(id), "id");
    ids.add(id);
    if (withDate) date(item.date);
  }
}

function validate(data) {
  const { briefing, manualSchedules } = record(data, "data");
  validateSchedules(manualSchedules, MAX_MANUAL, true);
  if (briefing === null) return;
  const saved = record(briefing, "briefing");
  date(saved.date);
  requireValue(typeof saved.updatedAt === "string" && Number.isFinite(Date.parse(saved.updatedAt)), "updatedAt");
  validateSchedules(saved.schedules, MAX_SCHEDULES, false);
  list(saved.mail, MAX_MAIL, "mail").forEach(mail);
  text(saved.note, TEXT_LIMIT, "note", true);
}

function apply(data, action) {
  switch (action.op) {
    case "replace-briefing":
      return {
        ...data,
        briefing: {
          date: date(action.date),
          updatedAt: new Date().toISOString(),
          schedules: list(action.schedules, MAX_SCHEDULES, "schedules").map((item) => ({
            ...schedule(item), id: randomUUID(),
          })),
          mail: list(action.mail, MAX_MAIL, "mail").map(mail),
          note: text(action.note, TEXT_LIMIT, "note", true),
        },
      };
    case "add-schedule":
      return {
        ...data,
        manualSchedules: [
          ...data.manualSchedules,
          { ...schedule(action), id: randomUUID(), date: date(action.date) },
        ],
      };
    case "edit-schedule":
    case "delete-schedule": {
      const id = identifier(action.id);
      const source = action.source;
      requireValue(source === "manual" || source === "muse", "source");
      const items = source === "manual" ? data.manualSchedules : data.briefing?.schedules ?? [];
      if (!items.some((item) => item.id === id)) throw new AppError(404, "일정을 찾을 수 없습니다.");
      const schedules = action.op === "edit-schedule"
        ? items.map((item) => item.id === id ? { ...item, ...schedule(action) } : item)
        : items.filter((item) => item.id !== id);
      return source === "manual"
        ? { ...data, manualSchedules: schedules }
        : { ...data, briefing: { ...data.briefing, schedules } };
    }
    default:
      throw new AppError(400, "알 수 없는 작업입니다.");
  }
}

export default { initial: () => ({ briefing: null, manualSchedules: [] }), validate, apply };
