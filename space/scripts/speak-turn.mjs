#!/usr/bin/env node
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { loadVoiceModules } from "./lib-paths.mjs";
import { openVoiceBackend, SecondEngineRefused } from "./voice-backend.mjs";

const DEFAULT_PORT = 47134;
const KEEP_MS = 24 * 60 * 60 * 1000;
const OWNED_FILE = ".muse-room-owned.json";
const TURN_FILE_PATTERN = /^turn-\d+-\d+\.(wav|failed)$/;
const WARMUP_TEXT = "準備ができました、ご主人様。";
const MAX_SEGMENTS = 8;
const MAX_SEGMENT_TEXT = 300;
const MAX_SEQ = 32;
const REFUSED_EXIT_CODE = 3;

const scriptDir = dirname(fileURLToPath(import.meta.url));

export function writeFileAtomically(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tempPath = join(dirname(filePath), `.${randomBytes(6).toString("hex")}.tmp`);
  try {
    writeFileSync(tempPath, content);
    renameSync(tempPath, filePath);
  } finally {
    rmSync(tempPath, { force: true });
  }
}

function readOwnedRegistry(voiceDir) {
  const file = join(voiceDir, OWNED_FILE);
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    if (Array.isArray(parsed?.files)) {
      return parsed.files.filter((entry) => typeof entry?.name === "string" && Number.isFinite(entry?.createdAt));
    }
  } catch {
  }
  return [];
}

function saveOwnedRegistry(voiceDir, files) {
  writeFileAtomically(join(voiceDir, OWNED_FILE), JSON.stringify({ version: 1, files }, null, 2));
}

export function recordOwnedVoiceFile(voiceDir, name, now = Date.now()) {
  const existing = readOwnedRegistry(voiceDir).filter((entry) => entry.name !== name);
  existing.push({ name, createdAt: now });
  saveOwnedRegistry(voiceDir, existing);
}

export function cleanupOwnedVoiceFiles(voiceDir, { now = Date.now(), keepMs = KEEP_MS } = {}) {
  const existing = readOwnedRegistry(voiceDir);
  const kept = [];
  const removed = [];
  for (const entry of existing) {
    if (!TURN_FILE_PATTERN.test(entry.name)) continue;
    const target = join(voiceDir, entry.name);
    if (!existsSync(target)) continue;
    const ageMs = now - Math.min(entry.createdAt, statSync(target).mtimeMs);
    if (ageMs > keepMs) {
      try {
        rmSync(target, { force: true });
        removed.push(entry.name);
      } catch {
        kept.push(entry);
      }
    } else {
      kept.push(entry);
    }
  }
  saveOwnedRegistry(voiceDir, kept);
  return removed;
}

function writeStatus(voiceDir, state, message = "") {
  writeFileAtomically(
    join(voiceDir, "status.json"),
    JSON.stringify({ state, message, at: new Date().toISOString() }),
  );
}

export function parseTurnInput(raw) {
  let input;
  try {
    input = JSON.parse(raw.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("표준입력은 {\"segments\":[{\"seq\":1,\"text\":\"...\"}]} 모양의 JSON이어야 합니다.");
  }
  const segments = input?.segments;
  if (!Array.isArray(segments) || segments.length < 1 || segments.length > MAX_SEGMENTS) {
    throw new Error(`segments는 1개부터 ${MAX_SEGMENTS}개까지의 배열이어야 합니다.`);
  }
  const parsed = segments.map((segment) => {
    const seq = segment?.seq;
    const text = typeof segment?.text === "string" ? segment.text.replace(/\s+/g, " ").trim() : "";
    if (!Number.isInteger(seq) || seq < 1 || seq > MAX_SEQ) throw new Error(`seq는 1부터 ${MAX_SEQ}까지의 정수여야 합니다.`);
    if (!text || [...text].length > MAX_SEGMENT_TEXT) throw new Error(`text는 1자부터 ${MAX_SEGMENT_TEXT}자까지여야 합니다.`);
    return { seq, text };
  });
  if (new Set(parsed.map(({ seq }) => seq)).size !== parsed.length) throw new Error("seq가 겹칩니다.");
  return parsed.sort((left, right) => left.seq - right.seq);
}

export function wavSeconds(audio) {
  if (audio.length < 44 || audio.toString("latin1", 0, 4) !== "RIFF") throw new Error("음성 엔진이 wav가 아닌 데이터를 돌려줬습니다.");
  const byteRate = audio.readUInt32LE(28);
  return byteRate ? Number(((audio.length - 44) / byteRate).toFixed(3)) : 0;
}

async function readStandardInput() {
  if (process.stdin.isTTY) throw new Error("문장 JSON을 표준입력으로 넘겨야 합니다.");
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

function recordFailure(voiceDir, turnId, segments, reason) {
  for (const { seq } of segments) {
    const name = `turn-${turnId}-${seq}.failed`;
    writeFileAtomically(join(voiceDir, name), reason);
    recordOwnedVoiceFile(voiceDir, name);
  }
}

async function main() {
  const { values: options } = parseArgs({
    options: {
      space: { type: "string" },
      home: { type: "string", default: join(homedir(), ".muse-room") },
      "room-home": { type: "string", default: "" },
      port: { type: "string", default: String(DEFAULT_PORT) },
      decoder: { type: "string", default: "" },
      setup: { type: "boolean", default: false },
      install: { type: "boolean", default: false },
      "second-engine": { type: "boolean", default: false },
      reference: { type: "string", default: "" },
      turn: { type: "string", default: "" },
      "worker-command": { type: "string", default: "" },
      "worker-args": { type: "string", default: "" },
    },
  });

  if (!options.space) throw new Error("--space <스페이스 폴더>가 필요합니다.");
  const spaceDir = resolve(options.space);
  const homeDir = resolve(options.home);
  const voiceDir = join(spaceDir, "shared", "voice");
  const turnId = Number(options.turn);
  if (!options.setup && (!Number.isInteger(turnId) || turnId < 1)) throw new Error("--turn <1 이상 정수>가 필요합니다.");
  const segments = options.setup ? [] : parseTurnInput(await readStandardInput());
  mkdirSync(voiceDir, { recursive: true });

  if (options.install) {
    const { installVoice } = await loadVoiceModules();
    const referenceWav = options.reference
      ? resolve(options.reference)
      : [resolve(scriptDir, "../voice/voicedesign_a.wav"), resolve(scriptDir, "../../voice/voicedesign_a.wav")].find((file) => existsSync(file)) ??
        resolve(scriptDir, "../voice/voicedesign_a.wav");
    writeStatus(voiceDir, "starting", "음성 엔진과 모델을 설치하는 중입니다.");
    await installVoice({ home: homeDir, referenceWav });
  }

  let pending = segments;
  try {
    const backend = await openVoiceBackend({
      homeDir,
      roomHome: options["room-home"] ? resolve(options["room-home"]) : homeDir,
      spaceDir,
      port: Number(options.port) || DEFAULT_PORT,
      decoder: options.decoder,
      workerCommand: options["worker-command"],
      workerArgs: options["worker-args"],
      secondEngine: options["second-engine"],
      onStarting: () => writeStatus(voiceDir, "starting", "음성 엔진을 시작하는 중입니다."),
    });

    if (options.setup) {
      const warmupSec = wavSeconds(await backend.speak(WARMUP_TEXT, 7));
      writeStatus(voiceDir, "ready");
      const removed = cleanupOwnedVoiceFiles(voiceDir);
      console.log(JSON.stringify({ ok: true, engine: backend.kind, started: backend.started, warmupSec, removed }));
      return;
    }

    for (const { seq } of segments) rmSync(join(voiceDir, `turn-${turnId}-${seq}.failed`), { force: true });
    const written = [];
    for (const { seq, text } of segments) {
      const audio = await backend.speak(text, seq);
      const durationSec = wavSeconds(audio);
      const name = `turn-${turnId}-${seq}.wav`;
      writeFileAtomically(join(voiceDir, name), audio);
      recordOwnedVoiceFile(voiceDir, name);
      writeStatus(voiceDir, "ready");
      written.push({ name, bytes: audio.length, durationSec });
      pending = pending.slice(1);
    }
    const removed = cleanupOwnedVoiceFiles(voiceDir);
    console.log(JSON.stringify({ ok: true, engine: backend.kind, started: backend.started, files: written, removed }));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    writeStatus(voiceDir, "error", reason);
    recordFailure(voiceDir, turnId, pending, reason);
    throw error;
  }
}

const isEntrypoint = process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url));
if (isEntrypoint) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(error instanceof SecondEngineRefused ? REFUSED_EXIT_CODE : 1);
  });
}
