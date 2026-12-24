import { randomUUID } from "node:crypto";
import { rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createCueApp } from "../cue-app.js";
import { resolveServedFile, sendFile } from "../files.js";
import { createAccess, isProxied } from "./access.js";
import { ensureDataHome, loadSettings, runFile, sessionSecret, SettingsError } from "./settings.js";

export const APP_NAME = "muse-room";
const DEFAULT_WEB_ROOT = fileURLToPath(new URL("../../../web/", import.meta.url));
const API_PATH = /^\/(cue|say|voice|inbox|apps|audio)(\/|$)/;
const WEB_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".wav": "audio/wav",
};
const SECURITY_HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
  "Content-Security-Policy":
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; " +
    "connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'",
};

function sendStatus(response, status, body) {
  response.statusCode = status;
  if (body === undefined) return response.end();
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.end(JSON.stringify(body));
}

function isSameMachine(request) {
  const { remoteAddress, localAddress } = request.socket;
  return !isProxied(request) && (remoteAddress === localAddress || /^(127\.|::1$|::ffff:127\.)/.test(remoteAddress ?? ""));
}

function staticHandler(webRoot) {
  return (request, response) => {
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.setHeader("Allow", "GET, HEAD");
      return sendStatus(response, 405, { error: "method not allowed" });
    }
    const address = /^\/(\?|$)/.test(request.url) ? "/home.html" : request.url;
    const file = resolveServedFile(webRoot, address, WEB_TYPES);
    const stats = file ? statSync(file, { throwIfNoEntry: false }) : undefined;
    if (!file || !stats?.isFile()) return sendStatus(response, 404, { error: "not found" });
    sendFile(request, response, file, stats, WEB_TYPES);
  };
}

export function createRoomServer({ environment, webRoot = DEFAULT_WEB_ROOT, instance = randomUUID(), now, report }) {
  const settings = loadSettings(environment);
  const { home } = settings;
  ensureDataHome(home);
  const app = createCueApp(
    {
      ...environment,
      CUE_FILE: join(home, "cue.json"),
      MUSE_INBOX_DIR: join(home, "inbox"),
      MUSE_APPS_DIR: join(home, "apps"),
      MUSE_TTS_OUT_DIR: join(home, "tts-out"),
      MUSE_TTS_REF_WAV: environment.MUSE_TTS_REF_WAV || join(home, "reference.wav"),
    },
    {
      isUnknownInboxHost: () => false,
      audioUrlFor: (route) => route.slice(1),
      publishedAudio: (route) => route.slice(1),
      speakWithTextWhenSilent: true,
      handleOther: staticHandler(resolve(webRoot)),
    },
  );
  const access = createAccess({ ...settings, secret: sessionSecret(home), now, report });

  function route(request, response) {
    if (!request.url.startsWith("/") || request.url.startsWith("//")) return sendStatus(response, 400, { error: "invalid path" });
    const { pathname } = new URL(request.url, "http://localhost");
    if (pathname === "/healthz") {
      return isSameMachine(request) ? sendStatus(response, 200, { app: APP_NAME, instance }) : sendStatus(response, 404);
    }
    if (pathname === "/login") return access.handleLogin(request, response);
    const isRead = request.method === "GET" || request.method === "HEAD";
    const isStaticRead = isRead && !API_PATH.test(pathname) && !request.url.startsWith("/apps");
    const verdict = access.check(request, { isStaticRead });
    if (verdict.status) return access.deny(request, response, verdict);
    app.handle(request, response);
  }

  const server = createServer((request, response) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.setHeader(name, value);
    try {
      route(request, response);
    } catch (error) {
      console.error(`request failed: ${error.message}`);
      if (!response.headersSent) sendStatus(response, 500, { error: "요청을 처리하지 못했습니다." });
      else response.destroy();
    }
  });

  async function stop() {
    await app.stop();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }

  return { server, settings, instance, stop };
}

function main() {
  let room;
  try {
    room = createRoomServer({ environment: process.env, instance: process.env.MUSE_ROOM_INSTANCE || undefined });
  } catch (error) {
    if (!(error instanceof SettingsError)) throw error;
    console.error(error.message);
    process.exit(1);
  }
  const { server, settings, instance, stop } = room;
  const record = runFile(settings.home);
  server.on("error", (error) => {
    console.error(`서버를 열지 못했습니다 (${settings.host}:${settings.port}): ${error.code ?? error.message}`);
    process.exit(1);
  });
  server.listen(settings.port, settings.host, () => {
    writeFileSync(record, JSON.stringify({ pid: process.pid, instance, host: settings.host, port: settings.port }));
    console.log(`${new Date().toISOString()} 뮤즈 룸 ${settings.host}:${settings.port}  데이터: ${settings.home}`);
  });
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, () => {
      rmSync(record, { force: true });
      void stop().finally(() => process.exit(0));
    });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
