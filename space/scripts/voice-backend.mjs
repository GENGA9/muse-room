import { spawn } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOM_APP_NAME = "muse-room";
const PROBE_TIMEOUT_MS = 2_000;
const STATUS_TIMEOUT_MS = 5_000;
const SPEAK_TIMEOUT_MS = 180_000;
const READY_WAIT_MS = 180_000;
const ENGINE_NOT_LOADED = ["off", "missing", "failed", "external"];
const WILDCARD_HOSTS = { "0.0.0.0": "127.0.0.1", "::": "::1" };

const daemonScript = join(dirname(fileURLToPath(import.meta.url)), "voice-daemon.mjs");

export class SecondEngineRefused extends Error {}

const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

function readText(file) {
  try {
    return readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  } catch {
    return null;
  }
}

async function fetchJson(url, options, timeoutMs) {
  try {
    const response = await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
    const body = await response.json().catch(() => null);
    return { status: response.status, body };
  } catch {
    return null;
  }
}

async function requestWav(url, headers, text, seed) {
  const response = await fetch(url, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ text, seed }),
    signal: AbortSignal.timeout(SPEAK_TIMEOUT_MS),
  });
  if (!response.ok) {
    const problem = await response.json().catch(() => null);
    throw new Error(problem?.error ?? `HTTP ${response.status}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

export async function probeRoomVoice(roomHome, environment = process.env) {
  let record;
  try {
    record = JSON.parse(readText(join(roomHome, "server.json")) ?? "null");
  } catch {
    return { state: "none" };
  }
  if (!record?.port || !record.instance) return { state: "none" };
  const host = WILDCARD_HOSTS[record.host] ?? record.host ?? "127.0.0.1";
  const base = `http://${host.includes(":") ? `[${host}]` : host}:${record.port}`;
  const health = await fetchJson(`${base}/healthz`, {}, PROBE_TIMEOUT_MS);
  if (health?.body?.app !== ROOM_APP_NAME || health.body.instance !== record.instance) return { state: "none" };
  const password = environment.MUSE_ROOM_PASSWORD || readText(join(roomHome, "password"))?.trim();
  const headers = password ? { Authorization: `Bearer ${password}` } : {};
  const status = await fetchJson(`${base}/speech/status`, { headers }, STATUS_TIMEOUT_MS);
  if (status?.status !== 200) return { state: "blocking", reason: "옛 방의 음성 상태를 확인하지 못했습니다." };
  if (ENGINE_NOT_LOADED.includes(status.body?.state)) return { state: "none" };
  const capability = await fetchJson(
    `${base}/speech/synthesize`,
    { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: "{}" },
    STATUS_TIMEOUT_MS,
  );
  if (capability?.status !== 400) return { state: "blocking", reason: "옛 방 버전이 음성 함께 쓰기를 지원하지 않습니다." };
  return { state: "reusable", speak: (text, seed) => requestWav(`${base}/speech/synthesize`, headers, text, seed) };
}

const daemonUrl = (port, path) => `http://127.0.0.1:${port}${path}`;

async function daemonHealth(port) {
  return (await fetchJson(daemonUrl(port, "/health"), {}, PROBE_TIMEOUT_MS))?.body ?? null;
}

async function stopDaemon(port) {
  await fetchJson(daemonUrl(port, "/stop"), { method: "POST" }, PROBE_TIMEOUT_MS);
}

function approvalFile(homeDir) {
  return join(homeDir, "space-voice", "second-engine-approved");
}

function launchDaemon({ homeDir, spaceDir, port, decoder, workerCommand, workerArgs }) {
  const runDir = join(homeDir, "space-voice");
  mkdirSync(runDir, { recursive: true });
  const logFd = openSync(join(runDir, "daemon.log"), "a");
  const args = [daemonScript, "--home", homeDir, "--space", spaceDir, "--port", String(port)];
  if (decoder) args.push("--decoder", decoder);
  if (workerCommand) args.push("--worker-command", workerCommand);
  if (workerArgs) args.push("--worker-args", workerArgs);
  spawn(process.execPath, args, { cwd: runDir, detached: true, stdio: ["ignore", logFd, logFd], windowsHide: true }).unref();
}

async function waitForDaemon(port) {
  const deadline = Date.now() + READY_WAIT_MS;
  while (Date.now() < deadline) {
    const health = await daemonHealth(port);
    if (health?.ok) return;
    if (health && ["failed", "missing", "off"].includes(health.state)) {
      throw new Error(health.reason ?? "음성 엔진을 준비하지 못했습니다.");
    }
    await sleep(300);
  }
  throw new Error("음성 엔진 준비 시간이 초과되었습니다.");
}

export async function openVoiceBackend(options) {
  const { homeDir, roomHome = homeDir, port, secondEngine = false, onStarting = () => {}, environment = process.env } = options;
  const room = await probeRoomVoice(roomHome, environment);
  if (room.state === "reusable") {
    if (await daemonHealth(port)) await stopDaemon(port);
    return { kind: "room", started: false, speak: room.speak };
  }
  const speak = (text, seed) => requestWav(daemonUrl(port, "/speak"), {}, text, seed);
  const health = await daemonHealth(port);
  if (health?.ok) return { kind: "daemon", started: false, speak };
  if (!health) {
    if (secondEngine) {
      mkdirSync(dirname(approvalFile(homeDir)), { recursive: true });
      writeFileSync(approvalFile(homeDir), "");
    }
    if (room.state === "blocking" && !existsSync(approvalFile(homeDir))) {
      throw new SecondEngineRefused(
        `${room.reason} 같은 음성 모델이 두 번 올라가 메모리를 두 배 쓰므로 새 엔진을 켜지 않았습니다. 사용자에게 물어 옛 방을 업데이트하거나 끈 뒤 다시 실행하고, 메모리를 두 배 써도 좋다는 승인을 받았을 때만 --second-engine을 붙이세요.`,
      );
    }
    onStarting();
    launchDaemon(options);
  }
  await waitForDaemon(port);
  return { kind: "daemon", started: !health, speak };
}
