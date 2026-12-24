import { AppError } from "../home-apps.js";

export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
export const MAX_BODY_BYTES = 64 * 1024;
export const TEXT_REQUEST_BYTES = 400 * 1024;
const MAX_ITEMS = 500;
const MAX_INDEX_BYTES = 960 * 1024;
const INDEX_WARNING_BYTES = 800 * 1024;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const KINDS = new Set(["note", "link", "photo"]);
export const PHOTO_TYPES = { png: "image/png", jpg: "image/jpeg", webp: "image/webp", gif: "image/gif" };

export function check(condition, message) {
  if (!condition) throw new AppError(400, message);
}

export function isId(value) {
  return typeof value === "string" && ID.test(value);
}

export function record(value) {
  check(value && typeof value === "object" && !Array.isArray(value), "항목 형식이 올바르지 않습니다.");
  return value;
}

function text(value, limit, field) {
  check(typeof value === "string" && value.length <= limit, `${field}은(는) ${limit}자까지 입력할 수 있습니다.`);
  return value.trim();
}

export function normalize(value) {
  return value.normalize("NFKC").toLowerCase();
}

export function userFields(value, kind) {
  const title = text(value.title, 160, "제목");
  let url = null;
  if (kind === "link") {
    const address = text(value.url, 2048, "주소");
    check(/^https?:\/\//i.test(address) && URL.canParse(address), "http:// 또는 https:// 주소를 입력해 주세요.");
    url = new URL(address).href;
    check(url.length <= 2048, "주소는 2048자까지 입력할 수 있습니다.");
  } else {
    check(value.url === null || value.url === undefined, "링크 자료에만 주소를 넣을 수 있습니다.");
  }
  return { title, url };
}

export function bodyText(value, kind) {
  check(typeof value === "string", "본문은 글이어야 합니다.");
  if (Buffer.byteLength(value) > MAX_BODY_BYTES) throw new AppError(413, "본문은 UTF-8 기준 64 KiB까지 저장할 수 있습니다.");
  check(kind !== "note" || value.trim(), "메모 내용을 입력해 주세요.");
  return value;
}

export function museFields(value) {
  const title = text(value.title, 160, "뮤즈 제목");
  const summary = text(value.summary, 600, "뮤즈 요약");
  check(Array.isArray(value.tags) && value.tags.length <= 8, "태그는 8개까지 넣을 수 있습니다.");
  const tags = new Map();
  for (const tag of value.tags) {
    const cleaned = text(tag, 32, "태그");
    check(cleaned, "빈 태그는 넣을 수 없습니다.");
    tags.set(normalize(cleaned), cleaned);
  }
  check(title || summary || tags.size, "제목, 요약, 태그 중 하나 이상을 넣어 주세요.");
  return { title, summary, tags: [...tags.values()] };
}

export function validate(data) {
  const { items } = record(data);
  check(Array.isArray(items) && items.length <= MAX_ITEMS, "서재 항목 목록이 올바르지 않습니다.");
  const ids = new Set();
  for (const entry of items) {
    const item = record(entry);
    check(isId(item.id) && !ids.has(item.id) && KINDS.has(item.kind), "서재 항목 식별자가 올바르지 않습니다.");
    ids.add(item.id);
    check(typeof item.createdAt === "string" && Number.isFinite(Date.parse(item.createdAt)), "날짜가 올바르지 않습니다.");
    check(typeof item.pinned === "boolean", "고정 상태가 올바르지 않습니다.");
    userFields(item, item.kind);
    check(item.bodyKey === null ? item.kind !== "note" : isId(item.bodyKey), "본문 파일 이름이 올바르지 않습니다.");
    check(item.kind === "photo" ? Object.hasOwn(PHOTO_TYPES, item.photo) : item.photo === null, "사진 형식이 올바르지 않습니다.");
    if (item.muse !== null) {
      museFields(record(item.muse));
      check(typeof item.muse.updatedAt === "string" && Number.isFinite(Date.parse(item.muse.updatedAt)), "정리 날짜가 올바르지 않습니다.");
    }
  }
}

function indexBytes(data) {
  return Buffer.byteLength(JSON.stringify(data));
}

export function checkedIndex(data) {
  if (data.items.length > MAX_ITEMS || indexBytes(data) > MAX_INDEX_BYTES) {
    throw new AppError(413, "서재 저장 공간이 찼습니다. 필요 없는 항목을 직접 삭제하거나 제목·요약·태그를 줄여 주세요.");
  }
  return data;
}

export function capacity(data) {
  return { count: data.items.length, nearLimit: data.items.length >= 450 || indexBytes(data) >= INDEX_WARNING_BYTES };
}

export function findItem(data, id) {
  check(isId(id), "항목 식별자가 올바르지 않습니다.");
  const item = data.items.find((entry) => entry.id === id);
  if (!item) throw new AppError(404, "서재 항목을 찾을 수 없습니다.");
  return item;
}

export function describe(item) {
  const { bodyKey, photo, ...fields } = item;
  return fields;
}

export function photoExtension(bytes) {
  if (bytes.subarray(0, 16).equals(Buffer.from("89504e470d0a1a0a0000000d49484452", "hex")) && bytes.length >= 33) return "png";
  if (bytes.length >= 4 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "jpg";
  if (bytes.length >= 13 && ["GIF87a", "GIF89a"].includes(bytes.toString("ascii", 0, 6))) return "gif";
  if (bytes.length >= 20 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP" &&
      ["VP8 ", "VP8L", "VP8X"].includes(bytes.toString("ascii", 12, 16))) return "webp";
  throw new AppError(415, "PNG, JPEG, WebP, GIF 사진만 저장할 수 있습니다.");
}
