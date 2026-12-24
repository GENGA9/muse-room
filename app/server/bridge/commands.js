import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, openSync, renameSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  bridgeFiles, DEFAULT_PROXY_PORT, loadBridgeConfig, museIdentity, parseNasAddress, readStatus, runningSender,
  saveBridgeConfig,
} from "./home.js";
import { describeProblem } from "./messages.js";

const SENDER_SCRIPT = fileURLToPath(new URL("./sender-main.js", import.meta.url));
const START_WAIT_MS = 4000;
const STOP_LIMIT_MS = 10_000;
const MAX_LOG_BYTES = 2 * 1024 * 1024;

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

const USAGE = `사용법: bridge.sh pair [NAS공개키 NAS주소[:터널포트]] [--proxy-port 번호]
        bridge.sh start | stop | status`;

export const isPaired = (home) => Boolean(loadBridgeConfig(home));

function pair(home, args) {
  const { publicLine } = museIdentity(home);
  const values = [...args];
  let proxyPort = DEFAULT_PROXY_PORT;
  const flag = values.indexOf("--proxy-port");
  if (flag >= 0) [, proxyPort] = values.splice(flag, 2).map(Number);
  if (!values.length) {
    console.log(`뮤즈 공개 키 (NAS 설정 화면에 그대로 붙여 넣으세요. 공개해도 되는 값입니다):\n${publicLine}`);
    console.log("\nNAS 공개 키와 주소를 받으면: bash bridge.sh pair <NAS공개키> <NAS주소:8790>");
    return true;
  }
  const [nasKey, addressText] = values;
  const address = parseNasAddress(addressText);
  if (values.length !== 2 || !address || !Number.isInteger(proxyPort) || proxyPort < 0 || proxyPort > 65535) {
    console.error(USAGE);
    return false;
  }
  try {
    saveBridgeConfig(home, { nasKey, ...address, proxyPort });
  } catch (error) {
    if (error.code !== "invalid-public-key") throw error;
    console.error("NAS 공개 키는 mbr1-nas: 로 시작하는 한 줄입니다.");
    return false;
  }
  console.log(`짝짓기 정보를 저장했습니다 (NAS ${address.host}:${address.port}).`);
  console.log(`뮤즈 공개 키 (NAS 설정 화면에 붙여 넣으세요):\n${publicLine}`);
  console.log("이제 bash bridge.sh start 로 켜세요.");
  return true;
}

export async function stopBridge(home, { quiet = false } = {}) {
  const running = runningSender(home);
  if (!running) {
    if (!quiet) console.log("켜져 있는 다리가 없습니다.");
    return true;
  }
  process.kill(running.pid, "SIGTERM");
  const deadline = Date.now() + STOP_LIMIT_MS;
  while (Date.now() < deadline) {
    const now = readStatus(home);
    const gone = now?.instance !== running.instance || now.state === "stopped" || !runningSender(home);
    if (gone) {
      if (!quiet) console.log("다리를 껐습니다.");
      return true;
    }
    await pause(100);
  }
  console.error(`다리가 꺼지지 않았습니다. 프로세스 번호: ${running.pid}`);
  return false;
}

function openLog(files) {
  if ((statSync(files.log, { throwIfNoEntry: false })?.size ?? 0) > MAX_LOG_BYTES) renameSync(files.log, `${files.log}.old`);
  return openSync(files.log, "a", 0o600);
}

export async function startBridge(home, environment = process.env) {
  if (!isPaired(home)) {
    console.error("짝짓기를 먼저 하세요 (bash bridge.sh pair).");
    return false;
  }
  if (!(await stopBridge(home, { quiet: true }))) return false;
  const instance = randomUUID();
  const log = openLog(bridgeFiles(home));
  const child = spawn(process.execPath, [SENDER_SCRIPT], {
    env: { ...environment, MUSE_ROOM_HOME: home, MUSE_BRIDGE_INSTANCE: instance },
    detached: true,
    stdio: ["ignore", log, log],
    windowsHide: true,
  });
  closeSync(log);
  let exited = false;
  child.on("exit", () => (exited = true));
  child.unref();
  const deadline = Date.now() + START_WAIT_MS;
  let status = null;
  while (!exited && Date.now() < deadline) {
    status = readStatus(home);
    if (status?.instance === instance && status.state !== "connecting") break;
    await pause(100);
  }
  if (exited) {
    console.error(`다리를 켜지 못했습니다. 로그: ${bridgeFiles(home).log}`);
    return false;
  }
  console.log(`다리를 켰습니다. ${stateLine(status?.instance === instance ? status : { state: "connecting" })}`);
  return true;
}

function stateLine({ state, problem }) {
  if (state === "connected") return "NAS에 연결되어 있습니다.";
  if (state === "connecting") return "NAS에 연결하는 중입니다. 접속 승인 요청이 뜨면 승인하세요.";
  return problem ? describeProblem(problem) : "연결을 기다리는 중입니다.";
}

export function bridgeStatus(home) {
  const config = loadBridgeConfig(home);
  if (!config) {
    console.log("다리: 짝짓기를 하지 않았습니다.");
    return false;
  }
  const running = runningSender(home);
  if (!running) {
    console.log(`다리: 꺼져 있습니다. (NAS ${config.host}:${config.port}) bash bridge.sh start 로 켜세요.`);
    return false;
  }
  console.log(`다리: ${stateLine(running)} (NAS ${config.host}:${config.port}, 프로세스 ${running.pid})`);
  if (running.lastConnectedAt) console.log(`다리 마지막 연결: ${running.lastConnectedAt}`);
  return running.state === "connected";
}

export async function bridgeCommand(home, [action, ...args]) {
  if (action === "pair") return pair(home, args);
  if (action === "start" && !args.length) return startBridge(home);
  if (action === "stop" && !args.length) return stopBridge(home);
  if (action === "status" && !args.length) return bridgeStatus(home);
  console.error(USAGE);
  return false;
}
