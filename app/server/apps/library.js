import { randomUUID } from "node:crypto";
import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AppError } from "../home-apps.js";
import { parseJsonObject } from "../say.js";
import {
  MAX_PHOTO_BYTES, PHOTO_TYPES, TEXT_REQUEST_BYTES, bodyText, capacity, check, checkedIndex, describe, findItem,
  isId, museFields, normalize, photoExtension, userFields, validate,
} from "../library/records.js";

const stores = new WeakMap();

function assetDirectory(context) {
  return join(context.directory, "assets");
}

function bodyName(key) {
  return `${key}.txt`;
}

function photoName(item) {
  return `${item.id}.${item.photo}`;
}

function retire(context, name) {
  stores.get(context).delete(name);
  try {
    rmSync(join(assetDirectory(context), name), { force: true });
  } catch (error) {
    console.error(`library asset cleanup failed (${name}): ${error.code ?? error.message}`);
  }
}

function start(context) {
  stores.set(context, new Map());
  let items;
  try {
    const snapshot = context.read();
    if (!snapshot.revision) return;
    ({ items } = snapshot.data);
  } catch (error) {
    if (error instanceof AppError) return;
    throw error;
  }
  const referenced = new Set();
  for (const item of items) {
    if (item.bodyKey) referenced.add(bodyName(item.bodyKey));
    if (item.photo) referenced.add(photoName(item));
  }
  let files;
  try {
    files = readdirSync(assetDirectory(context), { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  for (const file of files) {
    const [key, extension, extra] = file.name.split(".");
    if (file.isFile() && isId(key) && extra === undefined && (extension === "txt" || Object.hasOwn(PHOTO_TYPES, extension)) && !referenced.has(file.name)) {
      retire(context, file.name);
    }
  }
}

function readAsset(context, name, head = false) {
  const file = join(assetDirectory(context), name);
  if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) throw new AppError(500, "서재 자료 파일을 읽을 수 없습니다.");
  return head ? undefined : readFileSync(file);
}

function contentFor(context, item, searchable = false) {
  if (!item.bodyKey) return "";
  const name = bodyName(item.bodyKey);
  const cache = stores.get(context);
  if (!cache.has(name)) cache.set(name, { text: readAsset(context, name).toString("utf8") });
  const content = cache.get(name);
  if (searchable) return content.searchable ??= normalize(content.text);
  return content.text;
}

function replace(data, id, change) {
  return { items: data.items.map((item) => item.id === id ? change : item) };
}

function apply(data, action) {
  const item = findItem(data, action.id);
  if (action.op === "muse-organize") {
    const fields = ["op", "id", "title", "summary", "tags"];
    check(Object.keys(action).every((field) => fields.includes(field)), "뮤즈 정리는 제목·요약·태그만 저장할 수 있습니다.");
    const muse = { ...museFields(action), updatedAt: new Date().toISOString() };
    return checkedIndex(replace(data, item.id, { ...item, muse }));
  }
  if (action.op === "pin") {
    check(typeof action.pinned === "boolean", "고정 상태가 올바르지 않습니다.");
    return checkedIndex(replace(data, item.id, { ...item, pinned: action.pinned }));
  }
  throw new AppError(400, "알 수 없는 서재 작업입니다.");
}

function saveWithAssets(context, revision, transform) {
  const staged = [];
  const obsolete = [];
  function stage(name, bytes) {
    const directory = assetDirectory(context);
    mkdirSync(directory, { recursive: true });
    const file = openSync(join(directory, name), "wx");
    staged.push(name);
    try {
      writeFileSync(file, bytes);
    } finally {
      closeSync(file);
    }
  }
  let snapshot;
  try {
    snapshot = context.update(revision, (data) => transform(data, stage, obsolete));
  } catch (error) {
    for (const name of staged) retire(context, name);
    throw error;
  }
  for (const name of obsolete) retire(context, name);
  return { body: { revision: snapshot.revision } };
}

function createItem(kind, fields, bodyKey, photo = null) {
  return { id: randomUUID(), kind, ...fields, bodyKey, photo, pinned: false, createdAt: new Date().toISOString(), muse: null };
}

function upload(context, searchParams, bytes) {
  if (bytes.length > MAX_PHOTO_BYTES) throw new AppError(413, "사진 한 장은 10 MiB까지 저장할 수 있습니다.");
  const version = searchParams.get("revision");
  check(version !== null && /^\d+$/.test(version), "revision이 필요합니다.");
  const photo = photoExtension(bytes);
  const item = createItem("photo", { title: "", url: null }, null, photo);
  return saveWithAssets(context, Number(version), (data, stage) => {
    const next = checkedIndex({ items: [item, ...data.items] });
    stage(photoName(item), bytes);
    return next;
  });
}

function changeItem(context, bytes) {
  const action = parseJsonObject(bytes);
  return saveWithAssets(context, action.revision, (data, stage, obsolete) => {
    if (action.op === "delete") {
      const item = findItem(data, action.id);
      if (item.bodyKey) obsolete.push(bodyName(item.bodyKey));
      if (item.photo) obsolete.push(photoName(item));
      return { items: data.items.filter(({ id }) => id !== item.id) };
    }
    check(action.op === "add" || action.op === "edit", "알 수 없는 서재 작업입니다.");
    const previous = action.op === "edit" ? findItem(data, action.id) : null;
    const kind = previous?.kind ?? action.kind;
    check(previous || kind === "note" || kind === "link", "메모 또는 링크를 선택해 주세요.");
    const fields = userFields(action, kind);
    const body = bodyText(action.body, kind);
    const sameBody = previous && body === contentFor(context, previous);
    const bodyKey = sameBody ? previous.bodyKey : body ? randomUUID() : null;
    const item = previous ? { ...previous, ...fields, bodyKey } : createItem(kind, fields, bodyKey);
    const next = checkedIndex(previous ? replace(data, item.id, item) : { items: [item, ...data.items] });
    if (!sameBody && bodyKey) stage(bodyName(bodyKey), body);
    if (!sameBody && previous?.bodyKey) obsolete.push(bodyName(previous.bodyKey));
    return next;
  });
}

function pageParams(query) {
  const offset = Number(query.get("offset") ?? 0);
  const limit = Number(query.get("limit") ?? 24);
  check(Number.isSafeInteger(offset) && offset >= 0 && Number.isInteger(limit) && limit >= 1 && limit <= 50, "조회 범위가 올바르지 않습니다.");
  return { offset, limit };
}

function listItems(context, snapshot, query) {
  const { offset, limit } = pageParams(query);
  const kind = query.get("kind") ?? "";
  const tag = normalize(query.get("tag") ?? "");
  const input = (query.get("q") ?? "").trim();
  check(input.length <= 200, "검색어는 200자까지 입력할 수 있습니다.");
  const terms = normalize(input).split(/\s+/).filter(Boolean);
  const tags = new Map();
  const matches = [];
  for (const item of snapshot.data.items) {
    const itemTags = (item.muse?.tags ?? []).map(normalize);
    item.muse?.tags.forEach((label, index) => tags.set(itemTags[index], label));
    if ((kind && item.kind !== kind) || (tag && !itemTags.includes(tag))) continue;
    if (terms.length) {
      const text = normalize([item.title, item.url, item.muse?.title, item.muse?.summary, ...itemTags].join("\n"));
      const remaining = terms.filter((term) => !text.includes(term));
      if (remaining.length) {
        const body = contentFor(context, item, true);
        if (!remaining.every((term) => body.includes(term))) continue;
      }
    }
    matches.push(item);
  }
  matches.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.createdAt.localeCompare(a.createdAt));
  return { body: {
    revision: snapshot.revision,
    ...capacity(snapshot.data),
    total: matches.length,
    offset,
    tags: [...tags.values()].sort((a, b) => a.localeCompare(b, "ko")),
    items: matches.slice(offset, offset + limit).map((item) => ({
      ...describe(item), excerpt: contentFor(context, item).trim().slice(0, 160),
    })),
  } };
}

function route({ method, path, searchParams, body }, context) {
  const [name, id] = path;
  if (path.length === 1 && method === "POST") {
    if (name === "upload") return upload(context, searchParams, body);
    if (name === "items") return changeItem(context, body);
  }
  if (method !== "GET" && method !== "HEAD") return;
  if (path.length === 1 && (name === "pending" || name === "items")) {
    const snapshot = context.read();
    if (name === "items") return listItems(context, snapshot, searchParams);
    const { offset, limit } = pageParams(searchParams);
    const pending = snapshot.data.items.filter((item) => item.muse === null);
    return { body: {
      revision: snapshot.revision, total: pending.length,
      items: pending.slice(offset, offset + limit).map(({ id, kind, title }) => ({ id, kind, title })),
    } };
  }
  if (path.length !== 2 || (name !== "items" && name !== "photo")) return;
  const snapshot = context.read();
  const item = findItem(snapshot.data, id);
  if (name === "items") return { body: { revision: snapshot.revision, item: { ...describe(item), body: contentFor(context, item) } } };
  if (!item.photo) throw new AppError(404, "사진을 찾을 수 없습니다.");
  return {
    headers: { "Content-Type": PHOTO_TYPES[item.photo], "X-Content-Type-Options": "nosniff" },
    body: readAsset(context, photoName(item), method === "HEAD"),
  };
}

function bodyLimit(path) {
  if (path.length !== 1) return undefined;
  if (path[0] === "upload") return MAX_PHOTO_BYTES;
  if (path[0] === "items") return TEXT_REQUEST_BYTES;
}

export default { initial: () => ({ items: [] }), validate, apply, start, route, bodyLimit };
