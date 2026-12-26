#!/usr/bin/env node
import { createHash, randomBytes } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { readPictureHeader } from "./picture-header.mjs";
import { readTextIfPresent, renameWaitingForReaders, writeFileAtomically } from "./space-files.mjs";

export const REQUIRED_SCENES = ["normal", "smile", "shy", "surprised", "sad", "angry"];
export const OPTIONAL_SCENES = ["talk", "blink"];
export const MAX_PICTURE_BYTES = 8 * 1024 * 1024;
export const LONGEST_SIDE = 4096;
export const SHORTEST_SIDE = 400;
export const LONGEST_NAME = 20;

const SCENES = [...REQUIRED_SCENES, ...OPTIONAL_SCENES];
export const MAID_ID = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;
const RESERVED_IDS = new Set(["muse", "default"]);
const PICTURE_FILE = /^[\p{L}\p{N}_][\p{L}\p{N}_.\- ]*\.(?:png|jpe?g|webp)$/iu;
const CONTROL_CHARACTER = /\p{C}/u;
const LONGEST_CREDIT = 200;
const FACE_SIDE = { least: 0.01, most: 0.6 };
export const MANIFEST = "maid.json";

export class MaidRejected extends Error {
  constructor(problems) {
    super(`등록하지 않았습니다. 고칠 것 ${problems.length}개:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
    this.problems = problems;
  }
}

const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const lengthOf = (text) => [...text].length;

function readManifest(folder, problems) {
  const text = readTextIfPresent(join(folder, MANIFEST));
  if (text === null) {
    problems.push(`${MANIFEST}이 없습니다: ${folder}`);
    return {};
  }
  try {
    const manifest = JSON.parse(text.replace(/^\uFEFF/, ""));
    if (isRecord(manifest)) return manifest;
  } catch {
  }
  problems.push(`${MANIFEST}을 JSON 객체로 읽을 수 없습니다.`);
  return {};
}

function checkId(id, problems) {
  if (typeof id !== "string" || !MAID_ID.test(id)) {
    problems.push("id는 영어 소문자·숫자·붙임표(-)로 1~32자여야 하고, 붙임표로 시작하거나 끝날 수 없습니다.");
    return null;
  }
  if (RESERVED_IDS.has(id)) {
    problems.push(`id로 쓸 수 없는 이름입니다: ${id}`);
    return null;
  }
  return id;
}

function checkName(name, problems) {
  const trimmed = typeof name === "string" ? name.trim() : "";
  if (trimmed && lengthOf(trimmed) <= LONGEST_NAME && !CONTROL_CHARACTER.test(trimmed)) return trimmed;
  problems.push(`name은 1~${LONGEST_NAME}자의 보이는 글자여야 합니다.`);
  return null;
}

function checkFace(face, problems) {
  const sides = isRecord(face) ? [face.x, face.y, face.w, face.h] : [];
  if (sides.length !== 4 || !sides.every((side) => typeof side === "number" && side >= 0 && side <= 1)) {
    problems.push("face에는 x, y, w, h가 모두 0~1 사이의 숫자로 있어야 합니다.");
    return null;
  }
  const [x, y, w, h] = sides;
  if (x + w > 1 || y + h > 1) problems.push("face 상자가 그림 밖으로 나갑니다(x+w와 y+h는 1 이하).");
  if ([w, h].some((side) => side < FACE_SIDE.least || side > FACE_SIDE.most)) {
    problems.push(`face의 w와 h는 ${FACE_SIDE.least}~${FACE_SIDE.most}이어야 합니다. 얼굴만 감싸는 상자를 적으세요.`);
  }
  return { x, y, w, h };
}

function checkCredit(credit, problems) {
  if (credit === undefined || credit === null) return { source: null, author: null };
  const read = (field) => {
    const value = isRecord(credit) ? credit[field] : undefined;
    if (value === undefined || value === null) return null;
    if (typeof value === "string" && lengthOf(value) <= LONGEST_CREDIT && !CONTROL_CHARACTER.test(value)) return value.trim() || null;
    problems.push(`credit.${field}는 ${LONGEST_CREDIT}자 이하의 글자여야 합니다.`);
    return null;
  };
  if (!isRecord(credit)) problems.push("credit은 source와 author를 가진 객체여야 합니다.");
  return { source: read("source"), author: read("author") };
}

function readPicture(folder, scene, name, problems) {
  if (typeof name !== "string" || name !== basename(name) || !PICTURE_FILE.test(name)) {
    problems.push(`${scene}: 파일 이름은 폴더 바로 안의 png·jpg·webp 이름이어야 합니다.`);
    return null;
  }
  const file = join(folder, name);
  const stats = lstatSync(file, { throwIfNoEntry: false });
  if (!stats?.isFile()) {
    problems.push(`${scene}: 파일이 없습니다: ${name}`);
    return null;
  }
  if (stats.size > MAX_PICTURE_BYTES) {
    problems.push(`${scene}: ${name}이 한 장 상한 ${MAX_PICTURE_BYTES}바이트를 넘습니다(${stats.size}바이트). webp나 jpeg로 다시 저장하세요.`);
    return null;
  }
  const content = readFileSync(file);
  const header = readPictureHeader(content);
  if (!header) {
    problems.push(`${scene}: ${name}의 실제 내용이 png·jpeg·webp가 아닙니다.`);
    return null;
  }
  if (!header.complete) problems.push(`${scene}: ${name}이 끝까지 저장되지 않은 그림입니다.`);
  if (header.animated) problems.push(`${scene}: ${name}은 움직이는 그림입니다. 정지 그림을 쓰세요.`);
  if (header.rotated) problems.push(`${scene}: ${name}에 회전 표시(EXIF)가 있어 방에서 다른 방향으로 보입니다. 바로 세워 png나 webp로 다시 저장하세요.`);
  const [short, long] = [header.width, header.height].sort((left, right) => left - right);
  if (short < SHORTEST_SIDE || long > LONGEST_SIDE) {
    problems.push(`${scene}: 크기 ${header.width}x${header.height}를 쓸 수 없습니다(짧은 변 ${SHORTEST_SIDE} 이상, 긴 변 ${LONGEST_SIDE} 이하).`);
  }
  return { scene, name, content, ...header };
}

function checkPictures(folder, files, problems) {
  if (!isRecord(files)) {
    problems.push("files에 장면 이름과 파일 이름을 적어야 합니다.");
    return [];
  }
  const missing = REQUIRED_SCENES.filter((scene) => files[scene] === undefined);
  if (missing.length) problems.push(`필수 장면이 빠졌습니다: ${missing.join(", ")}`);
  const unknown = Object.keys(files).filter((scene) => !SCENES.includes(scene));
  if (unknown.length) problems.push(`모르는 장면 이름입니다: ${unknown.join(", ")} (쓸 수 있는 이름: ${SCENES.join(", ")})`);
  const pictures = SCENES.filter((scene) => files[scene] !== undefined).flatMap((scene) => readPicture(folder, scene, files[scene], problems) ?? []);
  const sizes = new Map();
  for (const { scene, width, height } of pictures) {
    const size = `${width}x${height}`;
    sizes.set(size, [...(sizes.get(size) ?? []), scene]);
  }
  if (sizes.size > 1) {
    problems.push(`모든 그림의 가로세로 크기가 같아야 합니다: ${[...sizes].map(([size, scenes]) => `${size}(${scenes.join(", ")})`).join(", ")}`);
  }
  return pictures;
}

export function inspectMaid(folder) {
  const problems = [];
  if (!existsSync(folder)) throw new MaidRejected([`폴더가 없습니다: ${folder}`]);
  const manifest = readManifest(folder, problems);
  const id = checkId(manifest.id, problems);
  const name = checkName(manifest.name, problems);
  const face = checkFace(manifest.face, problems);
  const credit = checkCredit(manifest.credit, problems);
  const pictures = checkPictures(folder, manifest.files, problems);
  return { id, name, face, credit, pictures, problems };
}

function removeIfEmpty(folder) {
  if (existsSync(folder) && readdirSync(folder).length === 0) rmdirSync(folder);
}

function writePictures(home, revision, pictures, rename) {
  const incoming = join(home, `.incoming-${randomBytes(6).toString("hex")}`);
  const target = join(home, revision);
  try {
    mkdirSync(incoming, { recursive: true });
    for (const { scene, type, content } of pictures) writeFileSync(join(incoming, `${scene}.${type}`), content);
    renameWaitingForReaders(incoming, target, rename);
  } finally {
    rmSync(incoming, { recursive: true, force: true });
  }
  return target;
}

export function registerMaid({ space, from, replace = false, checkOnly = false, now = new Date(), rename = renameSync }) {
  const { id, name, face, credit, pictures, problems } = inspectMaid(resolve(from));
  const spaceRoot = resolve(space);
  if (!existsSync(spaceRoot)) problems.push(`스페이스 폴더가 없습니다: ${spaceRoot}`);
  const home = id && join(spaceRoot, "shared", "maids", id);
  const current = home && join(home, MANIFEST);
  const replaces = Boolean(current && existsSync(current));
  if (replaces && !replace) problems.push(`이미 등록된 id입니다: ${id}. 바꾸려면 --replace를 붙이고, 새 메이드면 다른 id를 쓰세요.`);
  if (problems.length) throw new MaidRejected(problems);

  const [{ width, height }] = pictures;
  const scenes = pictures.map(({ scene }) => scene);
  const summary = { id, name, width, height, scenes, bytes: pictures.reduce((sum, { content }) => sum + content.length, 0) };
  if (checkOnly) return { ...summary, registered: false, replaces };

  const hash = createHash("sha256").update(`${now.toISOString()}${randomBytes(8).toString("hex")}`);
  for (const { content } of pictures) hash.update(content);
  const revision = hash.digest("hex").slice(0, 16);
  let written = null;
  let backup = null;
  try {
    written = writePictures(home, revision, pictures, rename);
    if (replaces) {
      backup = join(home, `maid.backup-${now.toISOString().replace(/[:.]/g, "-")}.json`);
      copyFileSync(current, backup);
    }
    writeFileAtomically(current, JSON.stringify({ version: 1, id, name, width, height, face, credit, revision, registeredAt: now.toISOString() }, null, 2), { rename });
  } catch (error) {
    if (written) rmSync(written, { recursive: true, force: true });
    if (backup) rmSync(backup, { force: true });
    removeIfEmpty(home);
    throw error;
  }
  return { ...summary, registered: true, replaces, revision, backup };
}

function main() {
  const { values: options } = parseArgs({
    options: {
      space: { type: "string" },
      from: { type: "string" },
      replace: { type: "boolean", default: false },
      check: { type: "boolean", default: false },
    },
  });
  if (!options.space) throw new Error("--space <스페이스 폴더>를 지정하세요.");
  if (!options.from) throw new Error("--from <그림 세트 폴더>를 지정하세요.");
  console.log(JSON.stringify(registerMaid({ space: options.space, from: options.from, replace: options.replace, checkOnly: options.check })));
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
