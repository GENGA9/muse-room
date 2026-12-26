import { randomBytes } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const BUSY_CODES = new Set(["EACCES", "EBUSY", "EPERM"]);
const BUSY_ATTEMPTS = 8;
const BUSY_PAUSE_MS = 25;

const temporaryName = () => `.muse-room-${randomBytes(6).toString("hex")}.tmp`;
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export function renameWaitingForReaders(from, to, rename) {
  for (let attempt = 1; ; attempt++) {
    try {
      return rename(from, to);
    } catch (error) {
      if (!BUSY_CODES.has(error.code) || attempt >= BUSY_ATTEMPTS) throw error;
      pause(BUSY_PAUSE_MS);
    }
  }
}

export function writeFileAtomically(filePath, content, { temporaryRoot = tmpdir(), rename = renameSync } = {}) {
  const directory = dirname(filePath);
  mkdirSync(directory, { recursive: true });
  const outside = join(temporaryRoot, temporaryName());
  const beside = join(directory, temporaryName());
  try {
    writeFileSync(outside, content);
    try {
      renameWaitingForReaders(outside, filePath, rename);
    } catch (error) {
      if (error.code !== "EXDEV") throw error;
      copyFileSync(outside, beside);
      renameWaitingForReaders(beside, filePath, rename);
    }
  } finally {
    rmSync(outside, { force: true });
    rmSync(beside, { force: true });
  }
}

export function readTextIfPresent(filePath) {
  try {
    return readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
}

export function writeFileIfChanged(filePath, content, sameContent = (before, after) => before === after) {
  const before = readTextIfPresent(filePath);
  if (before !== null && sameContent(before, content)) return false;
  writeFileAtomically(filePath, content);
  return true;
}

function sameStateAndMessage(before, after) {
  try {
    const left = JSON.parse(before);
    const right = JSON.parse(after);
    return left.state === right.state && left.message === right.message;
  } catch {
    return false;
  }
}

export function writeVoiceStatus(voiceDir, state, message = "", { newEvent = false } = {}) {
  const content = JSON.stringify({ state, message, at: new Date().toISOString() });
  return writeFileIfChanged(join(voiceDir, "status.json"), content, newEvent ? () => false : sameStateAndMessage);
}
