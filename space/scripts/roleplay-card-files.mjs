import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { cardsIn } from "./card-shape.mjs";
import { readPictureHeader } from "./picture-header.mjs";

export const CARD_FILE = "card.json";
export const PICTURE_KINDS = ["backgrounds", "portraits"];
export const PICTURE_ID = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
export const PICTURE_TYPES = ["webp", "png", "jpeg", "jpg"];
export const CARD_PACK = "server/src/roleplay-card-pack.ts";
const SETTINGS_FILE = "server/src/config.json";
const BUILTIN_CARDS = "server/src/roleplay/worlds/index.ts";
const PICTURE_TABLE = "client/src/roleplay-art.ts";
const SERVER_CODE = "server/src/";
const PACKED_TEXT = /["'`]([A-Za-z0-9+/]{40,}={0,2})["'`]/g;
const READER_TIMEOUT_MS = 30_000;
const readerFile = fileURLToPath(new URL("./read-code-cards.mjs", import.meta.url));

const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

export function sameJson(left, right) {
  const ordered = (_key, value) => (isRecord(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : value);
  return JSON.stringify(left, ordered) === JSON.stringify(right, ordered);
}

export function packedCards(text) {
  const worlds = [];
  for (const [, packed] of text.matchAll(PACKED_TEXT)) {
    try {
      worlds.push(...cardsIn(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(packed, "base64")))));
    } catch {
      continue;
    }
  }
  return worlds;
}

export function codeCards(files) {
  const run = spawnSync(process.execPath, [readerFile, ...files.map((file) => pathToFileURL(resolve(file)).href)], { encoding: "utf8", timeout: READER_TIMEOUT_MS, maxBuffer: 256 * 1024 * 1024, windowsHide: true });
  try {
    return JSON.parse(run.stdout);
  } catch {
    return files.map(() => ({ worlds: [], problem: "코드를 읽는 프로그램이 끝까지 돌지 못했습니다" }));
  }
}

export function pictureIdsOf(card) {
  const presentation = (card.worldDefinition ?? card).presentation;
  const places = presentation?.locations?.items ?? [];
  const people = presentation?.characters ?? [];
  const ids = {
    backgrounds: places.flatMap(({ background, variants }) => [background, ...Object.values(variants ?? {})]),
    portraits: people.flatMap(({ portrait, expressions }) => [portrait, ...Object.values(expressions ?? {})]),
  };
  return Object.fromEntries(PICTURE_KINDS.map((kind) => [kind, [...new Set(ids[kind].filter((id) => typeof id === "string" && PICTURE_ID.test(id)))]]));
}

export function pictureIn(folder, id) {
  return PICTURE_TYPES.map((type) => join(folder, `${id}.${type}`)).find((file) => lstatSync(file, { throwIfNoEntry: false })?.isFile()) ?? null;
}

function installedPictures(space) {
  const table = join(space, PICTURE_TABLE);
  const text = existsSync(table) ? readFileSync(table, "utf8") : "";
  const imported = new Map([...text.matchAll(/import\s+([\w$]+)\s+from\s+["']\.\/([^"']+)["']/g)].map(([, name, path]) => [name, join(space, "client", "src", path)]));
  const listed = new Map([...text.matchAll(/["']?([a-z0-9-]+)["']?\s*:\s*([\w$]+)\s*[,}]/g)].flatMap(([, id, name]) => (imported.has(name) ? [[id, imported.get(name)]] : [])));
  return (kind, id) => pictureIn(join(space, "client", "src", "art", kind), id) ?? (listed.has(id) && existsSync(listed.get(id)) ? listed.get(id) : null);
}

export function importable(world) {
  const { definition, openings, presentation, tags, cover } = world;
  return {
    worldDefinition: {
      ...definition,
      ...(openings ? { openings: openings.map(({ id, segments, choices }) => ({ id, segments, choices })) } : {}),
      ...(presentation ? { presentation } : {}),
    },
    tags: tags ?? definition.customTags ?? [],
    ...(cover ? { cover } : {}),
  };
}

function folderName(id, used) {
  const base = PICTURE_ID.test(id) ? id.slice(0, 48).replace(/-+$/, "") : "card";
  for (let number = 1; ; number++) {
    const name = number === 1 ? base : `${base}-${number}`;
    if (!used.has(name)) {
      used.add(name);
      return name;
    }
  }
}

const isCardCode = (path) => path.startsWith(SERVER_CODE) && /\.(?:[cm]?[jt]s|json)$/.test(path) && ![CARD_PACK, SETTINGS_FILE].includes(path);
const mentionsCards = (text) => /\b(?:validateWorld|importWorld|RoleplayWorld|openings|entries|BUILTIN_WORLDS|ROLEPLAY_CARD_PACK)\b/.test(text);
const usesOnlyOwnFiles = (text) => [...text.matchAll(/\bfrom\s*["']([^"']+)["']|\bimport\s*\(?\s*["']([^"']+)["']/g)].every(([, named, bare]) => (named ?? bare).startsWith(".") && !/privileged/.test(named ?? bare));

function cardsOfCode(space, code) {
  const readable = code.filter(({ path, text }) => !path.endsWith(".json") && usesOnlyOwnFiles(text));
  const results = readable.length ? codeCards(readable.map(({ path }) => join(space, path))) : [];
  return code.map(({ path, text }) => {
    if (path.endsWith(".json")) {
      try {
        return { worlds: cardsIn(JSON.parse(text)), problem: null };
      } catch {
        return { worlds: [], problem: "JSON으로 읽을 수 없습니다" };
      }
    }
    const { worlds, problem } = results[readable.findIndex((file) => file.path === path)] ?? { worlds: [], problem: "서버 기능을 함께 쓰는 코드라 실행하지 않았습니다" };
    return { worlds: [...worlds, ...packedCards(text)], problem };
  });
}

function releasedCards(released) {
  const pack = join(released, CARD_PACK);
  const builtin = join(released, BUILTIN_CARDS);
  return {
    packed: existsSync(pack) ? packedCards(readFileSync(pack, "utf8")) : [],
    builtin: existsSync(builtin) ? codeCards([builtin])[0].worlds : [],
  };
}

export function findCodeCards({ space, changed, released }) {
  const code = changed.filter(isCardCode).map((path) => ({ path, text: readFileSync(join(space, path), "utf8") })).filter(({ text }) => mentionsCards(text));
  if (code.length === 0 && !changed.includes(CARD_PACK)) return { cards: [], unread: [] };
  const before = releasedCards(released);
  const known = [...before.packed, ...before.builtin];
  const unread = [];
  const found = [];
  if (changed.includes(CARD_PACK)) {
    const packed = packedCards(readFileSync(join(space, CARD_PACK), "utf8"));
    found.push(...packed.map((world) => ({ world, path: CARD_PACK })));
    if (packed.length === 0 || packed.length < before.packed.length) {
      unread.push({ path: CARD_PACK, reason: `카드 ${packed.length}장만 읽었습니다(설치된 판의 원본은 ${before.packed.length}장)` });
    }
  }
  for (const [index, { worlds, problem }] of cardsOfCode(space, code).entries()) {
    const { path } = code[index];
    found.push(...worlds.map((world) => ({ world, path })));
    if (worlds.length === 0) unread.push({ path, reason: problem ?? "카드에 쓰는 코드가 바뀌었지만 꺼낼 카드를 찾지 못했습니다" });
  }
  const cards = [];
  for (const card of found) {
    if (![...known, ...cards.map(({ world }) => world)].some((world) => sameJson(world, card.world))) cards.push(card);
  }
  const releasedIds = new Set(known.map(({ definition }) => definition.id));
  return { cards: cards.map((card) => ({ ...card, change: releasedIds.has(card.world.definition.id) ? "modified" : "added" })), unread };
}

export function keepCodeCards({ space, keep, cards, isReleasedPicture }) {
  const used = new Set();
  const picture = installedPictures(space);
  return cards.map(({ world, path, change }) => {
    const folder = folderName(world.definition.id, used);
    const home = join(keep, "cards", folder);
    const card = importable(world);
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, CARD_FILE), JSON.stringify(card, null, 2), { flag: "wx" });
    const kept = [];
    const missing = [];
    const ids = pictureIdsOf(card);
    for (const kind of PICTURE_KINDS) {
      for (const id of ids[kind]) {
        const file = picture(kind, id);
        if (file === null) {
          missing.push(`${kind}/${id}`);
          continue;
        }
        if (isReleasedPicture(file)) continue;
        const content = readFileSync(file);
        const type = readPictureHeader(content)?.type;
        if (!type) {
          missing.push(`${kind}/${id}`);
          continue;
        }
        const target = join(home, kind, `${id}.${type}`);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, content, { flag: "wx" });
        kept.push(`${kind}/${basename(target)}`);
      }
    }
    return { folder: `cards/${folder}`, id: world.definition.id, name: world.definition.name, author: world.definition.author ?? "", from: path, change, pictures: kept, missingPictures: missing };
  });
}

export function readPictures(folder) {
  return PICTURE_KINDS.flatMap((kind) => {
    const home = join(folder, kind);
    if (!existsSync(home)) return [];
    return readdirSync(home, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map(({ name }) => ({ kind, id: basename(name, extname(name)), content: readFileSync(join(home, name)), name: `${kind}/${name}` }));
  });
}
