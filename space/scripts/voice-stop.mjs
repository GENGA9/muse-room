import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";

const ANSWER_TIMEOUT_MS = 2_000;
const STOP_WAIT_MS = 30_000;
const POLL_MS = 250;

const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
const realPath = (path) => (existsSync(path) ? realpathSync(path) : resolve(path));
const isSamePath = (left, right) => realPath(left) === realPath(right);

async function ask(port, path, method = "GET") {
  try {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { method, signal: AbortSignal.timeout(ANSWER_TIMEOUT_MS) });
    return { listening: true, body: await response.json().catch(() => null) };
  } catch (error) {
    return { listening: error.cause?.code !== "ECONNREFUSED", body: null };
  }
}

function readJsonLine(line) {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

function startedFromHome(homeDir, port) {
  const log = join(homeDir, "space-voice", "daemon.log");
  if (!existsSync(log)) return false;
  const latest = readFileSync(log, "utf8").split("\n").map(readJsonLine).findLast((entry) => entry?.listening === true && entry.port === port);
  return Number.isInteger(latest?.pid) && latest.pid > 0 && isRunning(latest.pid);
}

function isOwnDaemon(health, { homeDir, spaceDir, port }) {
  if (typeof health?.ok !== "boolean" || typeof health.state !== "string") return false;
  if (typeof health.home === "string") return isSamePath(health.home, homeDir) && isSamePath(health.space, spaceDir);
  return startedFromHome(homeDir, port);
}

export async function stopVoiceDaemon({ homeDir, spaceDir, port, waitMs = STOP_WAIT_MS }) {
  const first = await ask(port, "/health");
  if (!first.listening) return { stopped: false, wasRunning: false };
  if (!first.body) throw new Error(`포트 ${port}이 열려 있지만 음성 데몬의 답을 받지 못해 끄지 않았습니다. 프로세스를 찾아 끄지 말고 이 문구를 알리세요.`);
  if (!isOwnDaemon(first.body, { homeDir, spaceDir, port })) throw new Error(`포트 ${port}에서 답한 것이 이 방의 음성 데몬인지 확인되지 않아 끄지 않았습니다. 프로세스를 찾아 끄지 말고 이 문구를 알리세요.`);
  const deadline = Date.now() + waitMs;
  await ask(port, "/stop", "POST");
  while (Date.now() < deadline) {
    if (!(await ask(port, "/health")).listening) return { stopped: true, wasRunning: true };
    await sleep(POLL_MS);
  }
  throw new Error(`음성 데몬에 끄기를 요청했지만 ${Math.round(waitMs / 1000)}초 안에 끝나지 않았습니다. 강제로 끄지 말고 이 문구를 알리세요.`);
}
