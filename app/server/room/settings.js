import { randomBytes } from "node:crypto";
import { accessSync, chmodSync, constants, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { DEFAULT_DECODER } from "../voice/release.js";

export const DEFAULT_HOST = "127.0.0.1";
export const DEFAULT_PORT = 8787;
export const MIN_PASSWORD_LENGTH = 8;
export const PERSISTENT_HOME = "/home/hatch";
const DATA_FOLDER = ".muse-room";
const LOOPBACK_BINDINGS = new Set(["127.0.0.1", "::1", "localhost"]);

export class SettingsError extends Error {}

function isDirectory(path) {
  return statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
}

function isWritableDirectory(path) {
  if (!isDirectory(path)) return false;
  try {
    accessSync(path, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

export function dataHome(environment, { userHome = homedir(), persistentHome = PERSISTENT_HOME } = {}) {
  if (environment.MUSE_ROOM_HOME) return resolve(environment.MUSE_ROOM_HOME);
  const own = join(userHome, DATA_FOLDER);
  const keepsOwn = isDirectory(own) || resolve(userHome) === resolve(persistentHome) || !isWritableDirectory(persistentHome);
  return resolve(keepsOwn ? own : join(persistentHome, DATA_FOLDER));
}

export const settingsFile = (home) => join(home, "settings.json");
export const passwordFile = (home) => join(home, "password");
export const runFile = (home) => join(home, "server.json");
export const logFile = (home) => join(home, "server.log");

function readIfPresent(file) {
  try {
    return readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

function readSettingsFile(home) {
  const text = readIfPresent(settingsFile(home));
  if (text === null) return {};
  try {
    const value = JSON.parse(text);
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new TypeError();
    return value;
  } catch {
    throw new SettingsError(`설정 파일이 올바른 JSON 객체가 아닙니다: ${settingsFile(home)}`);
  }
}

function parsePort(value) {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new SettingsError(`포트가 올바르지 않습니다: ${value}`);
  return port;
}

function parsePublicOrigin(value) {
  if (!value) return null;
  const url = URL.canParse(value) ? new URL(value) : null;
  if (!url || !["http:", "https:"].includes(url.protocol)) {
    throw new SettingsError(`공개 주소는 http:// 또는 https:// 로 시작해야 합니다: ${value}`);
  }
  return url.origin;
}

function readPassword(environment, home) {
  const stored = environment.MUSE_ROOM_PASSWORD ? null : readIfPresent(passwordFile(home))?.trim();
  if (stored === "") throw new SettingsError(`암호 파일이 비어 있습니다. 지우고 install.sh를 다시 실행하세요: ${passwordFile(home)}`);
  const password = environment.MUSE_ROOM_PASSWORD || stored || null;
  if (password !== null && password.length < MIN_PASSWORD_LENGTH) {
    throw new SettingsError(`접근 암호는 ${MIN_PASSWORD_LENGTH}자 이상이어야 합니다.`);
  }
  return password;
}

export function loadSettings(environment) {
  const home = dataHome(environment);
  const file = readSettingsFile(home);
  const host = String(environment.MUSE_ROOM_HOST || file.host || DEFAULT_HOST);
  const password = readPassword(environment, home);
  if (!LOOPBACK_BINDINGS.has(host) && password === null) {
    throw new SettingsError(`HOST=${host} 로 외부에 열려면 접근 암호가 필요합니다. install.sh를 실행하거나 MUSE_ROOM_PASSWORD를 지정하세요.`);
  }
  return {
    home,
    host,
    port: parsePort(environment.MUSE_ROOM_PORT || file.port || DEFAULT_PORT),
    publicOrigin: parsePublicOrigin(environment.MUSE_ROOM_PUBLIC_URL || file.publicUrl),
    trustLoopback: environment.MUSE_ROOM_TRUST_LOOPBACK === "1" || file.trustLoopback === true,
    password,
    voiceEnabled: environment.MUSE_VOICE !== "off" && file.voice !== false,
    voiceDecoder: String(environment.MUSE_VOICE_DECODER || file.voiceDecoder || DEFAULT_DECODER),
  };
}

function writeSecretOnce(file, content) {
  try {
    writeFileSync(file, content, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  chmodSync(file, 0o600);
}

export function ensureDataHome(home) {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  chmodSync(home, 0o700);
}

export function ensurePassword(home) {
  writeSecretOnce(passwordFile(home), `${randomBytes(18).toString("base64url")}\n`);
}

export function ensureSettingsFile(home) {
  const defaults = { host: DEFAULT_HOST, port: DEFAULT_PORT, publicUrl: "", trustLoopback: false, voice: true, voiceDecoder: DEFAULT_DECODER };
  try {
    writeFileSync(settingsFile(home), `${JSON.stringify(defaults, null, 2)}\n`, { flag: "wx" });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
}

export function sessionSecret(home) {
  const file = join(home, "session-secret");
  writeSecretOnce(file, randomBytes(32).toString("hex"));
  return readFileSync(file, "utf8").trim();
}
