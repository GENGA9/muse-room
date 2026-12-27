#!/usr/bin/env node
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { cardsIn } from "./card-shape.mjs";
import { readPictureHeader } from "./picture-header.mjs";
import { CARD_FILE, importable, PICTURE_ID, pictureIdsOf, pictureIn, readPictures } from "./roleplay-card-files.mjs";
import { writeFileAtomically } from "./space-files.mjs";

const MAX_CARD_BYTES = 2 * 1024 * 1024;
const MAX_PICTURE_BYTES = 8 * 1024 * 1024;

const shortHash = (content) => createHash("sha256").update(content).digest("hex").slice(0, 8);

function readCard(from) {
  const file = join(from, CARD_FILE);
  if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) throw new Error(`${CARD_FILE}이 없습니다: ${from}`);
  let card;
  try {
    card = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    throw new Error(`${CARD_FILE}을 JSON으로 읽을 수 없습니다.`);
  }
  const cards = cardsIn(card);
  if (cards.length !== 1) throw new Error(`${CARD_FILE}에 카드 한 장(id·name·entries)이 들어 있어야 합니다.`);
  return importable(cards[0]);
}

function checkedPictures(from) {
  return readPictures(from).map((picture) => {
    const facts = readPictureHeader(picture.content);
    if (!PICTURE_ID.test(picture.id)) throw new Error(`그림 이름은 영어 소문자·숫자·붙임표(-) 1~64자여야 합니다: ${picture.name}`);
    if (!facts?.complete) throw new Error(`PNG·JPEG·WebP 그림이 아니거나 잘린 파일입니다: ${picture.name}`);
    if (picture.content.length > MAX_PICTURE_BYTES) throw new Error(`그림이 ${MAX_PICTURE_BYTES}바이트를 넘습니다: ${picture.name}`);
    return { ...picture, type: facts.type };
  });
}

function placePicture(space, { kind, id, content, type }) {
  const folders = [join(space, "client", "src", "art", kind), join(space, "shared", "roleplay-art", kind)];
  const holds = (name) => folders.map((folder) => pictureIn(folder, name)).filter(Boolean);
  const isSame = (files) => files.every((file) => readFileSync(file).equals(content));
  const existing = holds(id);
  const placedId = isSame(existing) ? id : `${id.slice(0, 55).replace(/-+$/, "")}-${shortHash(content)}`;
  const present = holds(placedId);
  if (!isSame(present)) throw new Error(`같은 이름의 다른 그림이 이미 있습니다: ${kind}/${placedId}`);
  return { kind, id, placedId, content, file: present.length ? null : join(folders[1], `${placedId}.${type}`) };
}

function withPictureNames(card, placed) {
  const renamed = (kind) => new Map(placed.filter((picture) => picture.kind === kind).map(({ id, placedId }) => [id, placedId]));
  const [backgrounds, portraits] = [renamed("backgrounds"), renamed("portraits")];
  const pick = (names, id) => names.get(id) ?? id;
  const pickAll = (names, ids) => Object.fromEntries(Object.entries(ids).map(([key, id]) => [key, pick(names, id)]));
  const next = structuredClone(card);
  const { presentation } = next.worldDefinition;
  for (const place of presentation?.locations?.items ?? []) {
    if (place.background) place.background = pick(backgrounds, place.background);
    if (place.variants) place.variants = pickAll(backgrounds, place.variants);
  }
  for (const person of presentation?.characters ?? []) {
    if (person.portrait) person.portrait = pick(portraits, person.portrait);
    if (person.expressions) person.expressions = pickAll(portraits, person.expressions);
  }
  return next;
}

export function addCard({ space, from, apply = false }) {
  const spaceRoot = realpathSync(resolve(space));
  const source = resolve(from);
  if (!existsSync(join(spaceRoot, "client", "src"))) throw new Error(`스페이스의 client/src 폴더가 없습니다: ${spaceRoot}`);
  const card = readCard(source);
  const placed = checkedPictures(source).map((picture) => placePicture(spaceRoot, picture));
  const content = `${JSON.stringify(withPictureNames(card, placed), null, 2)}\n`;
  if (Buffer.byteLength(content) > MAX_CARD_BYTES) throw new Error(`카드가 ${MAX_CARD_BYTES}바이트를 넘습니다.`);
  const definition = card.worldDefinition;
  const name = `${PICTURE_ID.test(definition.id) ? definition.id.slice(0, 48).replace(/-+$/, "") : "card"}-${shortHash(content)}`;
  const target = join(spaceRoot, "shared", "roleplay-cards", `${name}.json`);
  const used = pictureIdsOf(JSON.parse(content));
  const missingPictures = Object.entries(used).flatMap(([kind, ids]) =>
    ids.filter((id) => !placed.some((picture) => picture.kind === kind && picture.placedId === id) && !pictureIn(join(spaceRoot, "client", "src", "art", kind), id) && !pictureIn(join(spaceRoot, "shared", "roleplay-art", kind), id)).map((id) => `${kind}/${id}`));
  if (apply) {
    for (const { file, content: picture } of placed) if (file) writeFileAtomically(file, picture);
    if (!existsSync(target)) writeFileAtomically(target, content);
  }
  return {
    applied: apply,
    card: name,
    name: definition.name,
    author: definition.author ?? "",
    pictures: placed.map(({ kind, placedId }) => `${kind}/${placedId}`),
    renamedPictures: placed.filter(({ id, placedId }) => id !== placedId).map(({ kind, id, placedId }) => `${kind}/${id} → ${placedId}`),
    missingPictures,
    next: `roleplayAddCard {"card":"${name}"}`,
  };
}

function main() {
  const text = { type: "string" };
  const { values: options } = parseArgs({ options: { space: text, from: text, apply: { type: "boolean", default: false } } });
  if (!options.space || !options.from) throw new Error("--space <스페이스 폴더>와 --from <카드 폴더>를 지정하세요.");
  console.log(JSON.stringify(addCard(options), null, 2));
  if (!options.apply) console.error(`미리 보기입니다(${basename(options.from)}). 아무것도 쓰지 않았습니다. 이대로 놓으려면 --apply를 붙이세요.`);
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
