#!/usr/bin/env node
import { createHash, randomBytes } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { ClipRejected, convertClip } from "./clip-video.mjs";
import { MAID_ID, MANIFEST, REQUIRED_SCENES } from "./register-maid.mjs";
import { readTextIfPresent, renameWaitingForReaders, writeFileAtomically } from "./space-files.mjs";

export { ClipRejected } from "./clip-video.mjs";
export const CLIP_SCENES = [...REQUIRED_SCENES, "talk"];
export const LOOPED_SCENES = ["normal", "talk"];
export const MAX_CLIP_BYTES = 8 * 1024 * 1024;
export const DEFAULT_AREA = "figure";

const AREA_NAMES = ["figure", "upper", "face"];
const SIDE = "(?:0(?:\\.\\d{1,4})?|1(?:\\.0{1,4})?)";
const AREA_BOX = new RegExp(`^${SIDE}(?:,${SIDE}){3}$`);
const REVISION = /^[0-9a-f]{16}$/;
const CLIPS_FOLDER = "clips";
const CLIPS_MANIFEST = "clips.json";

const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const stampOf = (now) => now.toISOString().replace(/[:.]/g, "-");

function readJson(file) {
  try {
    const value = JSON.parse(readTextIfPresent(file) ?? "");
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

function readMaid(space, id) {
  if (typeof id !== "string" || !MAID_ID.test(id)) throw new ClipRejected("--id는 등록할 때 쓴 메이드 id여야 합니다(영어 소문자·숫자·붙임표).");
  const home = join(resolve(space), "shared", "maids", id);
  const maid = readJson(join(home, MANIFEST));
  if (!maid) throw new ClipRejected(`등록된 정지 그림 세트가 없습니다: ${id}. 그림 세트를 먼저 register-maid.mjs로 등록하세요.`);
  const { revision, width, height, name } = maid;
  if (!REVISION.test(revision) || !(width > 0) || !(height > 0)) throw new ClipRejected(`등록된 그림 세트의 maid.json이 올바르지 않습니다: ${id}`);
  return { home, revision, width, height, name, folder: join(home, CLIPS_FOLDER, revision) };
}

function readClips({ folder, revision }) {
  const file = join(folder, CLIPS_MANIFEST);
  if (!existsSync(file)) return { version: 1, pictures: revision, area: DEFAULT_AREA, clips: {} };
  const manifest = readJson(file);
  if (!manifest || manifest.pictures !== revision || !isRecord(manifest.clips)) {
    throw new ClipRejected(`${file}을 읽을 수 없습니다. 고치지 말고 그대로 사용자에게 알리세요.`);
  }
  return manifest;
}

function checkScene(scene) {
  if (!CLIP_SCENES.includes(scene)) throw new ClipRejected(`--scene은 ${CLIP_SCENES.join(", ")} 가운데 하나여야 합니다.`);
}

export function checkArea(area) {
  if (AREA_NAMES.includes(area)) return area;
  const [x, y, w, h] = AREA_BOX.test(area ?? "") ? area.split(",").map(Number) : [];
  if (w >= 0.02 && h >= 0.02 && x + w <= 1.0001 && y + h <= 1.0001) return area;
  throw new ClipRejected(`--area는 ${AREA_NAMES.join(", ")} 또는 그림 안의 상자 x,y,w,h(0~1, 소수점 아래 네 자리까지)여야 합니다.`);
}

function assertSamePictures(space, id, { revision }) {
  if (readMaid(space, id).revision !== revision) {
    throw new ClipRejected("영상을 바꾸는 동안 그림 세트가 새로 등록됐습니다. 새 그림으로 영상을 다시 만드세요. 아무것도 바꾸지 않았습니다.");
  }
}

function saveClips(maid, change, { now, rename }) {
  const file = join(maid.folder, CLIPS_MANIFEST);
  const next = change(readClips(maid));
  let backup = null;
  try {
    if (existsSync(file)) {
      backup = join(maid.folder, `clips.backup-${stampOf(now)}-${randomBytes(2).toString("hex")}.json`);
      copyFileSync(file, backup);
    }
    writeFileAtomically(file, JSON.stringify({ ...next, updatedAt: now.toISOString() }, null, 2), { rename });
  } catch (error) {
    if (backup) rmSync(backup, { force: true });
    throw error;
  }
  return { ...next, backup };
}

function removeIfEmpty(folder) {
  if (existsSync(folder) && readdirSync(folder).length === 0) rmdirSync(folder);
}

function placeVideo(folder, name, content, rename) {
  const incoming = join(folder, `.incoming-${randomBytes(6).toString("hex")}`);
  const target = join(folder, name);
  mkdirSync(folder, { recursive: true });
  try {
    writeFileSync(incoming, content);
    renameWaitingForReaders(incoming, target, rename);
  } finally {
    rmSync(incoming, { force: true });
  }
  return target;
}

function assertSize(bytes, used) {
  if (bytes <= MAX_CLIP_BYTES) return;
  const shorter = Math.max(0.5, Math.floor(((used * MAX_CLIP_BYTES) / bytes) * 9) / 10);
  throw new ClipRejected(`바꾼 영상이 ${bytes}바이트로 한 개 상한 ${MAX_CLIP_BYTES}바이트를 넘습니다. 화질은 낮추지 않습니다. 지금 ${used}초인 구간을 --seconds ${shorter} 정도로 줄이세요.`);
}

function sourceFile(video) {
  const file = resolve(video);
  if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) throw new ClipRejected(`영상 파일이 없습니다: ${file}`);
  return file;
}

export function addMaidClip({
  space, id, scene, video, start, seconds, play, area,
  replace = false, checkOnly = false, now = new Date(), rename = renameSync, convert = convertClip, tools = {},
}) {
  checkScene(scene);
  const maid = readMaid(space, id);
  const chosenArea = area === undefined ? undefined : checkArea(area);
  const plays = play ?? (LOOPED_SCENES.includes(scene) ? "loop" : "once");
  if (plays !== "loop" && plays !== "once") throw new ClipRejected("--play는 loop(되감아 반복) 또는 once(한 번)여야 합니다.");
  const from = sourceFile(video);
  const replaces = isRecord(readClips(maid).clips[scene]);
  if (replaces && !replace && !checkOnly) throw new ClipRejected(`${scene} 영상이 이미 있습니다. 바꾸려면 --replace를 붙이세요.`);

  const work = mkdtempSync(join(tmpdir(), "muse-maid-clip-"));
  try {
    const made = join(work, "clip.mp4");
    const facts = convert({ from, to: made, picture: maid, play: plays, start, seconds, ...tools });
    const content = readFileSync(made);
    assertSize(content.length, facts.used);
    const summary = { id, scene, play: plays, bytes: content.length, ...facts, pictures: maid.revision };
    if (checkOnly) return { ...summary, added: false, replaces };

    assertSamePictures(space, id, maid);
    const revision = createHash("sha256").update(`${now.toISOString()}${randomBytes(8).toString("hex")}`).update(content).digest("hex").slice(0, 16);
    let written = null;
    try {
      written = placeVideo(maid.folder, `${scene}-${revision}.mp4`, content, rename);
      const { clips, backup, area: savedArea } = saveClips(maid, (current) => {
        if (current.clips[scene] && !replace) throw new ClipRejected(`${scene} 영상이 그사이 추가됐습니다. 바꾸려면 --replace를 붙이세요.`);
        const { seconds: length, frames, fps, width, height } = facts;
        const entry = { revision, loop: plays === "loop", seconds: length, frames, fps, width, height, bytes: content.length, addedAt: now.toISOString() };
        return { ...current, area: chosenArea ?? current.area, clips: { ...current.clips, [scene]: entry } };
      }, { now, rename });
      return { ...summary, added: true, replaces, revision, area: savedArea, backup, have: CLIP_SCENES.filter((name) => clips[name]) };
    } catch (error) {
      if (written) rmSync(written, { force: true });
      removeIfEmpty(maid.folder);
      removeIfEmpty(dirname(maid.folder));
      throw error;
    }
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

export function removeMaidClip({ space, id, scene, now = new Date(), rename = renameSync }) {
  checkScene(scene);
  const maid = readMaid(space, id);
  if (!isRecord(readClips(maid).clips[scene])) throw new ClipRejected(`${scene} 영상이 없습니다.`);
  const { clips, backup } = saveClips(maid, (current) => ({ ...current, clips: Object.fromEntries(Object.entries(current.clips).filter(([name]) => name !== scene)) }), { now, rename });
  return { id, scene, removed: true, backup, have: CLIP_SCENES.filter((name) => clips[name]) };
}

export function setClipArea({ space, id, area, now = new Date(), rename = renameSync }) {
  const chosen = checkArea(area);
  const maid = readMaid(space, id);
  if (!existsSync(join(maid.folder, CLIPS_MANIFEST))) throw new ClipRejected("아직 영상이 없습니다. 영상을 추가할 때 --area를 함께 쓰세요.");
  const { backup } = saveClips(maid, (current) => ({ ...current, area: chosen }), { now, rename });
  return { id, area: chosen, backup };
}

export function listMaidClips({ space, id }) {
  const maid = readMaid(space, id);
  const { area, clips } = readClips(maid);
  const have = CLIP_SCENES.filter((scene) => clips[scene]);
  return { id, name: maid.name, pictures: maid.revision, width: maid.width, height: maid.height, area, clips, have, missing: CLIP_SCENES.filter((scene) => !clips[scene]) };
}

function numberOption(name, value) {
  if (value === undefined) return undefined;
  const number = Number(value);
  if (value.trim() === "" || !Number.isFinite(number)) throw new ClipRejected(`--${name}에는 초를 숫자로 적으세요.`);
  return number;
}

function main() {
  const text = { type: "string" };
  const flag = { type: "boolean", default: false };
  const { values: options } = parseArgs({
    options: { space: text, id: text, scene: text, video: text, start: text, seconds: text, play: text, area: text, ffmpeg: text, ffprobe: text, replace: flag, check: flag, remove: flag, list: flag },
  });
  const { space, id, scene, video, area } = options;
  if (!space) throw new ClipRejected("--space <스페이스 폴더>를 지정하세요.");
  if (options.list) return listMaidClips({ space, id });
  if (options.remove) return removeMaidClip({ space, id, scene });
  if (!video && !scene && area !== undefined) return setClipArea({ space, id, area });
  if (!video) throw new ClipRejected("--video <영상 파일>을 지정하세요.");
  const tools = { ...(options.ffmpeg && { ffmpeg: options.ffmpeg }), ...(options.ffprobe && { ffprobe: options.ffprobe }) };
  return addMaidClip({
    space, id, scene, video, area, tools,
    start: numberOption("start", options.start),
    seconds: numberOption("seconds", options.seconds),
    play: options.play,
    replace: options.replace,
    checkOnly: options.check,
  });
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    console.log(JSON.stringify(main()));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
