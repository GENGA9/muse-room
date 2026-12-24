import { randomUUID } from "node:crypto";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { IrodoriClient, SayError } from "./irodori.js";

const DEFAULT_TTS_SERVER = "http://127.0.0.1:7860";
const DEFAULT_REFERENCE_WAV = "../../_shared/muse-avatar/tts/samples/voicedesign_a.wav";
const DEFAULT_OUTPUT_DIRECTORY = "../../_shared/muse-avatar/tts/out";
const DEFAULT_KEPT_FILES = 20;
const MAX_PENDING_REQUESTS = 8;
const MAX_TEXT_LENGTH = 200;
const MAX_DISPLAY_LENGTH = 300;
const EXTRA_HOLD_SECONDS = 1;
const MIN_READING_SECONDS = 4;
const MAX_READING_SECONDS = 20;
const READING_SECONDS_PER_CHARACTER = 0.15;
const OWNED_FILE = /^say-\d{13}-[0-9a-f]{8}\.wav$/;

function configuredPath(value, fallback) {
  return value ? resolve(value) : fileURLToPath(new URL(fallback, import.meta.url));
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const newSayId = () => `say-${Date.now()}-${randomUUID().slice(0, 8)}`;

function readingSeconds(shown) {
  const seconds = 2 + [...shown].length * READING_SECONDS_PER_CHARACTER;
  return Number(Math.min(MAX_READING_SECONDS, Math.max(MIN_READING_SECONDS, seconds)).toFixed(2));
}

export function parseJsonObject(body) {
  let value;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
  } catch {
    throw new SayError(400, "본문은 UTF-8 JSON이어야 합니다.");
  }
  if (!isRecord(value)) throw new SayError(400, "본문은 JSON 객체여야 합니다.");
  return value;
}

export function requireText(text) {
  if (typeof text !== "string" || text.trim() === "") throw new SayError(400, "text가 필요합니다.");
  if ([...text].length > MAX_TEXT_LENGTH) {
    throw new SayError(400, `text는 ${MAX_TEXT_LENGTH}자까지입니다. 문장을 나눠 보내세요.`);
  }
  return text;
}

function optionalDisplay(display) {
  if (display === undefined || display === null) return undefined;
  if (typeof display !== "string") throw new SayError(400, "display는 문자열이어야 합니다.");
  if ([...display].length > MAX_DISPLAY_LENGTH) {
    throw new SayError(400, `display는 ${MAX_DISPLAY_LENGTH}자까지입니다. 문장을 나눠 보내세요.`);
  }
  return display.trim() === "" ? undefined : display;
}

export function parseSayRequest(body) {
  const { text, display, expression = "normal", motion = null, params = {}, holdSec, glasses, seed } = parseJsonObject(body);
  requireText(text);
  if (typeof expression !== "string") throw new SayError(400, "expression은 문자열이어야 합니다.");
  if (motion !== null && typeof motion !== "string") throw new SayError(400, "motion은 문자열이어야 합니다.");
  if (!isRecord(params)) throw new SayError(400, "params는 객체여야 합니다.");
  if (holdSec !== undefined && !(Number.isFinite(holdSec) && holdSec >= 0)) {
    throw new SayError(400, "holdSec은 0 이상의 숫자여야 합니다.");
  }
  if (glasses !== undefined && typeof glasses !== "boolean") throw new SayError(400, "glasses는 true 또는 false여야 합니다.");
  if (seed !== undefined && !Number.isSafeInteger(seed)) throw new SayError(400, "seed는 정수여야 합니다.");
  return { text, display: optionalDisplay(display), expression, motion, params, holdSec, glasses, seed };
}

export function wavDurationSeconds(wav) {
  if (wav.toString("latin1", 0, 4) !== "RIFF" || wav.toString("latin1", 8, 12) !== "WAVE") {
    throw new SayError(502, "Irodori-TTS가 wav가 아닌 데이터를 돌려줬습니다.");
  }
  let bytesPerSecond = 0;
  for (let offset = 12; offset + 8 <= wav.length; ) {
    const chunkId = wav.toString("latin1", offset, offset + 4);
    const chunkSize = wav.readUInt32LE(offset + 4);
    if (chunkId === "fmt ") bytesPerSecond = wav.readUInt32LE(offset + 16);
    if (chunkId === "data" && bytesPerSecond > 0) {
      return Math.min(chunkSize, wav.length - offset - 8) / bytesPerSecond;
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }
  throw new SayError(502, "wav 길이를 읽을 수 없습니다.");
}

export class SayService {
  pending = 0;
  queueTail = Promise.resolve();

  constructor(environment, publishCue, tts) {
    this.publishCue = publishCue;
    this.outputDirectory = configuredPath(environment.MUSE_TTS_OUT_DIR, DEFAULT_OUTPUT_DIRECTORY);
    this.keptFiles = Math.max(1, Math.floor(Number(environment.MUSE_TTS_KEEP)) || DEFAULT_KEPT_FILES);
    this.tts = tts ?? new IrodoriClient({
      server: environment.MUSE_TTS_SERVER || DEFAULT_TTS_SERVER,
      referenceWav: configuredPath(environment.MUSE_TTS_REF_WAV, DEFAULT_REFERENCE_WAV),
    });
  }

  say(request) {
    if (this.pending >= MAX_PENDING_REQUESTS) {
      return Promise.reject(new SayError(429, `대기 중인 대사가 ${MAX_PENDING_REQUESTS}개입니다. 잠시 뒤 보내세요.`));
    }
    this.pending++;
    const result = this.queueTail.then(() => this.generate(request));
    this.queueTail = result.catch(() => {}).finally(() => this.pending--);
    return result;
  }

  show({ text, display, expression, motion, params, holdSec, glasses }) {
    const id = newSayId();
    const shownSec = holdSec ?? readingSeconds(display ?? text);
    this.publishCue({ id, text, display, expression, motion, params, glasses, holdSec: shownSec });
    return { id, durationSec: shownSec };
  }

  audioPath(fileName) {
    return OWNED_FILE.test(fileName) ? join(this.outputDirectory, fileName) : null;
  }

  async generate({ text, display, expression, motion, params, holdSec, glasses, seed }) {
    const startedMs = performance.now();
    const wav = await this.tts.synthesize(text, seed);
    const durationSec = wavDurationSeconds(wav);
    const id = newSayId();
    await mkdir(this.outputDirectory, { recursive: true });
    await writeFile(join(this.outputDirectory, `${id}.wav`), wav);
    const genSec = (performance.now() - startedMs) / 1000;
    const audioRoute = `/audio/${id}.wav`;
    this.publishCue({
      id,
      text,
      display,
      expression,
      motion,
      params,
      glasses,
      holdSec: holdSec ?? Number((durationSec + EXTRA_HOLD_SECONDS).toFixed(2)),
      audio: audioRoute,
    });
    await this.discardOldFiles();
    return { id, audioRoute, durationSec: Number(durationSec.toFixed(3)), genSec: Number(genSec.toFixed(3)) };
  }

  async discardOldFiles() {
    const owned = (await readdir(this.outputDirectory)).filter((name) => OWNED_FILE.test(name)).sort();
    for (const name of owned.slice(0, -this.keptFiles)) {
      await rm(join(this.outputDirectory, name), { force: true }).catch((error) => console.error(error.message));
    }
  }
}
