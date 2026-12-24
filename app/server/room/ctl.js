import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { closeSync, existsSync, openSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { bridgeCommand, bridgeStatus, isPaired, startBridge, stopBridge } from "../bridge/commands.js";
import { installVoice } from "../voice/install.js";
import { addressOf, authorization, callRoom } from "./client.js";
import { runDoctor } from "./doctor.js";
import { APP_NAME } from "./server.js";
import {
  ensureDataHome, ensurePassword, ensureSettingsFile, loadSettings, logFile, passwordFile, runFile, dataHome, settingsFile, SettingsError,
} from "./settings.js";
import { reportVoice, speechCall, voiceLine } from "./voice-report.js";

const SERVER_SCRIPT = fileURLToPath(new URL("./server.js", import.meta.url));
const RELEASE_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const START_LIMIT_MS = 15_000;
const STOP_LIMIT_MS = 10_000;
const MAX_LOG_BYTES = 5 * 1024 * 1024;
const LOG_TAIL_LINES = 15;
const REFERENCE_WAV = join(RELEASE_ROOT, "voice/voicedesign_a.wav");
const VOICE_LOAD_LIMIT_MS = 300_000;
const DOCTOR_VOICE_WAIT_MS = 120_000;

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

function readRunRecord(home) {
  try {
    return JSON.parse(readFileSync(runFile(home), "utf8"));
  } catch {
    return null;
  }
}

async function answersAs(target, instance) {
  try {
    const response = await callRoom(target, "/healthz", { timeoutMs: 2000 });
    const health = JSON.parse(response.body.toString("utf8"));
    return health.app === APP_NAME && health.instance === instance;
  } catch {
    return false;
  }
}

async function runningServer(home) {
  const record = readRunRecord(home);
  return record && (await answersAs(record, record.instance)) ? record : null;
}

function logTail(home) {
  try {
    return readFileSync(logFile(home), "utf8").trimEnd().split("\n").slice(-LOG_TAIL_LINES).join("\n");
  } catch {
    return "";
  }
}

function openLog(home) {
  const file = logFile(home);
  if ((statSync(file, { throwIfNoEntry: false })?.size ?? 0) > MAX_LOG_BYTES) renameSync(file, `${file}.old`);
  return openSync(file, "a", 0o600);
}

function describe(settings, record) {
  const lines = [`주소(이 컴퓨터): ${addressOf(record.host, record.port)}/`];
  if (settings.publicOrigin) lines.push(`공개 주소: ${settings.publicOrigin}/`);
  lines.push(`데이터 폴더: ${settings.home}`);
  if (process.env.MUSE_ROOM_PASSWORD) lines.push("접근 암호: 환경 변수 MUSE_ROOM_PASSWORD");
  else if (existsSync(passwordFile(settings.home))) lines.push(`접근 암호 파일(대화에 붙이지 마세요): ${passwordFile(settings.home)}`);
  return lines.join("\n");
}

async function start() {
  const started = await startRoom();
  const home = dataHome(process.env);
  if (started && isPaired(home)) await startBridge(home);
  return started;
}

async function startRoom() {
  const home = dataHome(process.env);
  ensureDataHome(home);
  if (!process.env.MUSE_ROOM_PASSWORD) ensurePassword(home);
  const settings = loadSettings(process.env);
  const running = await runningServer(home);
  if (running) {
    console.log(`이미 켜져 있습니다.\n${describe(settings, running)}`);
    return true;
  }
  const instance = randomUUID();
  const log = openLog(home);
  const child = spawn(process.execPath, [SERVER_SCRIPT], {
    env: { ...process.env, MUSE_ROOM_INSTANCE: instance },
    detached: true,
    stdio: ["ignore", log, log],
    windowsHide: true,
  });
  closeSync(log);
  let exited = false;
  child.on("exit", () => (exited = true));
  child.unref();
  const target = { host: settings.host, port: settings.port };
  const deadline = Date.now() + START_LIMIT_MS;
  while (!exited && Date.now() < deadline) {
    if (readRunRecord(home)?.instance === instance && (await answersAs(target, instance))) {
      console.log(`뮤즈 룸을 켰습니다.\n${describe(settings, target)}`);
      return true;
    }
    await pause(150);
  }
  if (!exited) child.kill();
  console.error(`뮤즈 룸을 켜지 못했습니다. 로그: ${logFile(home)}\n${logTail(home)}`);
  return false;
}

async function stop() {
  const home = dataHome(process.env);
  if (isPaired(home) && !(await stopBridge(home))) return false;
  const record = await runningServer(home);
  if (!record) {
    rmSync(runFile(home), { force: true });
    console.log("켜져 있는 뮤즈 룸이 없습니다.");
    return true;
  }
  process.kill(record.pid, "SIGTERM");
  const deadline = Date.now() + STOP_LIMIT_MS;
  while (Date.now() < deadline) {
    if (!(await answersAs(record, record.instance))) {
      rmSync(runFile(home), { force: true });
      console.log("뮤즈 룸을 껐습니다.");
      return true;
    }
    await pause(150);
  }
  console.error(`뮤즈 룸이 꺼지지 않았습니다. 프로세스 번호: ${record.pid}`);
  return false;
}

async function status() {
  const home = dataHome(process.env);
  const record = await runningServer(home);
  if (!record) {
    console.log(`꺼져 있습니다.\n데이터 폴더: ${home}`);
    if (isPaired(home)) bridgeStatus(home);
    return false;
  }
  const settings = loadSettings(process.env);
  console.log(`켜져 있습니다. (프로세스 ${record.pid})\n${describe(settings, record)}`);
  try {
    console.log(voiceLine(await speechCall(record, settings.password, "GET", "/speech/status")));
  } catch (error) {
    console.log(`음성: 상태를 읽지 못했습니다 (${error.message})`);
  }
  if (isPaired(home)) bridgeStatus(home);
  return true;
}

async function checkRoom() {
  const home = dataHome(process.env);
  const record = await runningServer(home);
  if (!record) {
    console.log("[실패] 서버 응답: 뮤즈 룸이 꺼져 있습니다. start.sh로 켜세요.");
    return false;
  }
  console.log("[통과] 서버 응답");
  return runDoctor(record, loadSettings(process.env).password);
}

async function doctor() {
  const passed = await checkRoom();
  const record = await runningServer(dataHome(process.env));
  if (record) await reportVoice(record, loadSettings(process.env).password, { waitMs: DOCTOR_VOICE_WAIT_MS });
  const home = dataHome(process.env);
  if (isPaired(home)) bridgeStatus(home);
  return passed;
}

async function voice() {
  const { home, password, voiceEnabled } = loadSettings(process.env);
  if (!voiceEnabled) {
    console.log("[안내] 음성: 설정에서 꺼져 있어 설치하지 않습니다.");
    return true;
  }
  let changed;
  try {
    ({ changed } = await installVoice({ home, referenceWav: REFERENCE_WAV }));
  } catch (error) {
    console.log(`[안내] 음성 설치 실패: ${error.message}\n방은 글자 대사로 계속 동작합니다. 원인을 해결한 뒤 bash voice.sh 를 다시 실행하세요.`);
    return false;
  }
  const record = await runningServer(home);
  if (!record) {
    console.log("뮤즈 룸이 꺼져 있습니다. start.sh로 켜면 음성을 읽습니다.");
    return true;
  }
  try {
    const { state } = await speechCall(record, password, "GET", "/speech/status");
    if (changed || !["ready", "loading"].includes(state)) await speechCall(record, password, "POST", "/speech/reload");
  } catch (error) {
    console.log(`[안내] 켜져 있는 방에 음성을 알리지 못했습니다 (${error.message}). bash install.sh 를 다시 실행하세요.`);
    return false;
  }
  await reportVoice(record, password, { waitMs: VOICE_LOAD_LIMIT_MS });
  return true;
}

async function bridge(...args) {
  const folder = dataHome(process.env);
  ensureDataHome(folder);
  return bridgeCommand(folder, args);
}

async function home() {
  console.log(dataHome(process.env));
  return true;
}

export function verifyRelease(root) {
  let release;
  try {
    release = JSON.parse(readFileSync(join(root, "release.json"), "utf8"));
  } catch {
    return ["release.json을 읽을 수 없습니다."];
  }
  return release.files.flatMap(({ path, size, sha256 }) => {
    try {
      const content = readFileSync(join(root, path));
      if (content.length === size && createHash("sha256").update(content).digest("hex") === sha256) return [];
      return [`내용이 다릅니다: ${path}`];
    } catch {
      return [`파일이 없습니다: ${path}`];
    }
  });
}

async function install(...flags) {
  if (flags.some((flag) => flag !== "--no-voice")) {
    console.error("사용법: install.sh [--no-voice]");
    return false;
  }
  const broken = verifyRelease(RELEASE_ROOT);
  if (broken.length) {
    console.error(`설치 파일이 온전하지 않습니다. 저장소를 다시 받으세요.\n${broken.slice(0, 10).join("\n")}`);
    return false;
  }
  console.log("[통과] 설치 파일 점검");
  const home = dataHome(process.env);
  ensureDataHome(home);
  ensureSettingsFile(home);
  if (!process.env.MUSE_ROOM_PASSWORD) ensurePassword(home);
  loadSettings(process.env);
  console.log(`[통과] 데이터 폴더와 접근 암호 준비 (설정: ${settingsFile(home)})`);
  if (!((await stop()) && (await start()) && (await checkRoom()))) return false;
  if (flags.includes("--no-voice")) console.log("[안내] 음성 설치를 건너뜁니다. 나중에 bash voice.sh 로 설치할 수 있습니다.");
  else await voice();
  return true;
}

async function restart() {
  return (await stop()) && start();
}

async function readInput() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

async function api(method, path, body) {
  if (!method || !path) {
    console.error("사용법: api.sh GET|POST <경로> [JSON 또는 -]");
    return false;
  }
  const home = dataHome(process.env);
  const record = await runningServer(home);
  if (!record) {
    console.error("뮤즈 룸이 꺼져 있습니다. start.sh로 켜세요.");
    return false;
  }
  const content = body === "-" ? await readInput() : body;
  const response = await callRoom(record, `/${path.replace(/^\/+/, "")}`, {
    method: method.toUpperCase(),
    headers: {
      ...authorization(loadSettings(process.env).password),
      ...(content !== undefined && { "Content-Type": "application/json" }),
    },
    body: content,
    timeoutMs: 600_000,
  });
  process.stdout.write(response.body);
  if (response.body.length) process.stdout.write("\n");
  if (response.status >= 300) console.error(`HTTP ${response.status}`);
  return response.status < 300;
}

const COMMANDS = { install, start, stop, restart, status, doctor, voice, home, api, bridge };

async function main([command, ...args]) {
  if (!Object.hasOwn(COMMANDS, command ?? "")) {
    console.error(`사용법: ctl.js ${Object.keys(COMMANDS).join("|")}`);
    return false;
  }
  return COMMANDS[command](...args);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    (succeeded) => (process.exitCode = succeeded ? 0 : 1),
    (error) => {
      console.error(error instanceof SettingsError ? error.message : (error.stack ?? String(error)));
      process.exitCode = 1;
    },
  );
}
