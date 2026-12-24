import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { canonicalPublicKey, DEFAULT_TUNNEL_PORT, loadIdentity } from "./protocol.js";

export const DEFAULT_PROXY_PORT = 3130;
export const HEARTBEAT_MS = 2000;
export const STALE_AFTER_MS = 10_000;
const NAS_ADDRESS = /^(\[[0-9a-fA-F:.]+\]|[A-Za-z0-9._-]+)(?::(\d{1,5}))?$/;

export function bridgeFiles(home) {
  const folder = join(home, "bridge");
  return {
    folder,
    key: join(folder, "muse.pem"),
    config: join(folder, "config.json"),
    status: join(folder, "status.json"),
    log: join(folder, "sender.log"),
  };
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
}

const BUSY_CODES = new Set(["EPERM", "EACCES", "EBUSY"]);
const RENAME_ATTEMPTS = 50;
const RENAME_WAIT_MS = 10;

function replaceRetrying(from, to) {
  for (let attempt = 1; ; attempt++) {
    try {
      return renameSync(from, to);
    } catch (error) {
      if (!BUSY_CODES.has(error.code) || attempt === RENAME_ATTEMPTS) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, RENAME_WAIT_MS);
    }
  }
}

export function writeJson(file, value) {
  writeFileSync(`${file}.${process.pid}.tmp`, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  replaceRetrying(`${file}.${process.pid}.tmp`, file);
}

export function museIdentity(home) {
  const files = bridgeFiles(home);
  mkdirSync(files.folder, { recursive: true, mode: 0o700 });
  return loadIdentity(files.key, "muse");
}

export function parseNasAddress(text) {
  const match = NAS_ADDRESS.exec(String(text ?? "").trim());
  const port = Number(match?.[2] ?? DEFAULT_TUNNEL_PORT);
  if (!match || port < 1 || port > 65535) return null;
  return { host: match[1].replace(/^\[|\]$/g, ""), port };
}

export const loadBridgeConfig = (home) => readJson(bridgeFiles(home).config);
export const readStatus = (home) => readJson(bridgeFiles(home).status);

export function saveBridgeConfig(home, { nasKey, host, port, proxyPort }) {
  mkdirSync(bridgeFiles(home).folder, { recursive: true, mode: 0o700 });
  writeJson(bridgeFiles(home).config, { nasKey: canonicalPublicKey(nasKey, "nas"), host, port, proxyPort });
}

function processExists(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function runningSender(home, now = Date.now()) {
  const status = readStatus(home);
  const fresh = status && status.state !== "stopped" && now - Date.parse(status.updatedAt) < STALE_AFTER_MS;
  return fresh && processExists(status.pid) ? status : null;
}
