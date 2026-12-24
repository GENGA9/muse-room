import { randomUUID } from "node:crypto";
import { AppError } from "../home-apps.js";
import { webUrl } from "./network.js";

export const MAX_ITEMS = 50;
export const MIN_INTERVAL = 15;
export const DEFAULT_INTERVAL = 60;
const MAX_INTERVAL = 10_080;
const MODES = {
  text: ["between", "line", "whole"],
  price: ["auto", "between", "line", "whole"],
  stock: ["disappears", "appears"],
  feed: ["feed"],
};

function check(valid, message) {
  if (!valid) throw new AppError(400, message);
}

function required(value, max, message) {
  check(typeof value === "string" && value.length <= max && value.trim(), message);
  return value.trim();
}

export function config(value) {
  check(value && typeof value === "object" && !Array.isArray(value), "항목 설정이 필요합니다.");
  const { kind = "text", interval = DEFAULT_INTERVAL, target = null } = value;
  check(Object.hasOwn(MODES, kind), "확인할 종류를 선택해 주세요.");
  const mode = value.mode ?? MODES[kind][0];
  check(MODES[kind].includes(mode), "문구를 읽을 방식을 선택해 주세요.");
  check(Number.isInteger(interval) && interval >= MIN_INTERVAL && interval <= MAX_INTERVAL,
    "확인 간격은 15분에서 7일(10,080분) 사이로 정해 주세요.");
  const first = (mode === "line" || mode === "between" || kind === "stock") ?
    required(value.first, 240, "찾을 문구를 240자 이내로 입력해 주세요.") : "";
  const last = mode === "between" ? required(value.last, 240, "뒤 문구를 240자 이내로 입력해 주세요.") : "";
  check(kind !== "price" || target === null || (Number.isFinite(target) && target >= 0 && target <= Number.MAX_SAFE_INTEGER),
    "목표 가격을 0 이상의 숫자로 입력해 주세요.");
  return {
    name: required(value.name, 120, "이름을 120자 이내로 입력해 주세요."),
    url: webUrl(value.url).href, kind, mode, first, last, interval, target: kind === "price" ? target : null,
  };
}

export function source(item) {
  const { url, kind, mode, first, last } = item;
  return JSON.stringify([url, kind, mode, first, last]);
}

export function isId(value) {
  return typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
}

export function find(data, id) {
  const item = data.items.find((entry) => entry.id === id);
  if (!item) throw new AppError(404, "지켜보기 항목을 찾을 수 없습니다.");
  return item;
}

export function save(data, draft, previous, sample) {
  if (!previous && data.items.length >= MAX_ITEMS) throw new AppError(409, "항목은 최대 50개까지 등록할 수 있습니다.");
  if (previous && source(previous) === source(draft)) {
    return { items: data.items.map((item) => item.id === previous.id ? { ...item, ...draft } : item) };
  }
  const item = { ...draft, id: previous?.id ?? randomUUID(), generation: randomUUID(), paused: previous?.paused ?? false, seed: sample };
  return { items: previous ? data.items.map((old) => old.id === previous.id ? item : old) : [item, ...data.items] };
}

export function validate(data) {
  check(Array.isArray(data?.items) && data.items.length <= MAX_ITEMS, "항목 목록이 올바르지 않습니다.");
  const ids = new Set();
  for (const item of data.items) {
    const normalized = config(item);
    check(Object.keys(normalized).every((key) => normalized[key] === item[key]), "저장된 항목 설정이 올바르지 않습니다.");
    check(isId(item.id) && !ids.has(item.id) && isId(item.generation) && typeof item.paused === "boolean",
      "항목 번호나 상태가 올바르지 않습니다.");
    check(Number.isFinite(item.seed?.at) && typeof item.seed.value?.display === "string" &&
      item.seed.value.display.length <= 220, "첫 확인 기록이 올바르지 않습니다.");
    const { value } = item.seed;
    check(
      (item.kind === "text" && typeof value.key === "string" && /^[a-f0-9]{64}$/.test(value.key)) ||
      (item.kind === "price" && Number.isFinite(value.number) && typeof value.currency === "string" && value.currency.length <= 8) ||
      (item.kind === "stock" && typeof value.inStock === "boolean") ||
      (item.kind === "feed" && Array.isArray(value.keys) && value.keys.length <= 500 &&
        value.keys.every((key) => typeof key === "string" && /^[\w-]{16}$/.test(key))),
      "첫 확인 값이 올바르지 않습니다.");
    ids.add(item.id);
  }
}

export function apply(data, action) {
  if (action.op !== "pause" && action.op !== "delete") {
    throw new AppError(400, "추가와 수정은 먼저 미리 확인한 뒤 /settings에서 저장해 주세요.");
  }
  const item = find(data, action.id);
  if (action.op === "delete") return { items: data.items.filter(({ id }) => id !== item.id) };
  check(typeof action.paused === "boolean", "멈춤 상태가 올바르지 않습니다.");
  return { items: data.items.map((old) => old.id === item.id ? { ...old, paused: action.paused } : old) };
}
