import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { dataHome, DEFAULT_PORT, loadSettings, runFile } from "../room/settings.js";
import { bridgeFiles, DEFAULT_PROXY_PORT, HEARTBEAT_MS, loadBridgeConfig, museIdentity, readStatus, writeJson } from "./home.js";
import { describeProblem } from "./messages.js";
import { createSender, proxyFromEnvironment } from "./sender.js";

function roomPort(settings) {
  try {
    return JSON.parse(readFileSync(runFile(settings.home), "utf8")).port;
  } catch {
    return settings.port || DEFAULT_PORT;
  }
}

export function roomTargetFrom(environment) {
  return () => {
    const settings = loadSettings(environment);
    return { port: roomPort(settings), password: settings.password };
  };
}

export function startSender(environment, { instance = environment.MUSE_BRIDGE_INSTANCE, timings } = {}) {
  const home = dataHome(environment);
  const config = loadBridgeConfig(home);
  if (!config) throw new Error("짝짓기를 먼저 하세요 (bash bridge.sh pair).");
  const identity = museIdentity(home);
  const files = bridgeFiles(home);
  const state = {
    pid: process.pid,
    instance: instance ?? null,
    state: "connecting",
    problem: null,
    lastConnectedAt: readStatus(home)?.lastConnectedAt ?? null,
  };
  let lastLine = "";
  const save = () => {
    try {
      writeJson(files.status, { ...state, updatedAt: new Date().toISOString() });
    } catch (error) {
      console.error(`상태 파일을 쓰지 못했습니다 (${error.code ?? "unknown"}).`);
    }
  };

  const sender = createSender({
    identity,
    nasKeyLine: config.nasKey,
    target: { host: config.host, port: config.port },
    readProxy: () => proxyFromEnvironment(environment, config.proxyPort ?? DEFAULT_PROXY_PORT),
    roomTarget: roomTargetFrom(environment),
    timings,
    onState(change) {
      if (change.state === "connected" || state.state === "connected") state.lastConnectedAt = new Date().toISOString();
      state.state = change.state;
      if (change.problem !== undefined) state.problem = change.problem;
      const line = change.state === "connected" ? "NAS에 연결됐습니다." : change.problem ? describeProblem(change.problem) : null;
      if (line && line !== lastLine) console.log(`${new Date().toISOString()} ${line}`);
      if (line) lastLine = line;
      save();
    },
  });

  save();
  const heartbeat = setInterval(save, HEARTBEAT_MS);
  return {
    async stop() {
      clearInterval(heartbeat);
      await sender.stop();
    },
  };
}

function main() {
  const sender = startSender(process.env);
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, () => void sender.stop().finally(() => process.exit(0)));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
