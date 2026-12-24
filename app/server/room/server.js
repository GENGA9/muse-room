import { randomUUID } from "node:crypto";
import { readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createCueApp } from "../cue-app.js";
import { SayError } from "../irodori.js";
import { parseJsonObject, wavDurationSeconds } from "../say.js";
import { resolveServedFile, sendFile } from "../files.js";
import { CpuVoiceEngine } from "../voice/engine.js";
import { launchPlan } from "../voice/release.js";
import { createAccess, isProxied } from "./access.js";
import { ensureDataHome, loadSettings, runFile, sessionSecret, SettingsError } from "./settings.js";

export const APP_NAME = "muse-room";
export const SPEECH_CHECK_TEXT = "おかえりなさいませ。";
const MAX_SPEECH_BODY_BYTES = 16 * 1024;
const MAX_SPEECH_TEXT_LENGTH = 300;
const DEFAULT_WEB_ROOT = fileURLToPath(new URL("../../../web/", import.meta.url));
const API_PATH = /^\/(cue|say|voice|speech|inbox|apps|audio)(\/|$)/;
const WEB_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".iki": "application/json",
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
const AVATAR_POLICY = SECURITY_HEADERS["Content-Security-Policy"].replace("connect-src 'self';", "connect-src 'self' data:;");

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

function configuredModelPath(webRoot) {
  try {
    const { modelUrl } = JSON.parse(readFileSync(join(webRoot, "config.json"), "utf8"));
    if (typeof modelUrl === "string" && /^(?:[\w-]+\/)*[\w-]+\.iki$/.test(modelUrl)) return `/${modelUrl}`;
  } catch {
  }
  return null;
}

function staticHandler(webRoot) {
  const modelPath = configuredModelPath(webRoot);
  return (request, response) => {
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.setHeader("Allow", "GET, HEAD");
      return sendStatus(response, 405, { error: "method not allowed" });
    }
    const address = /^\/(\?|$)/.test(request.url) ? "/home.html" : request.url;
    const path = address.split("?", 1)[0];
    const file = resolveServedFile(webRoot, address, WEB_TYPES);
    if (file?.toLowerCase().endsWith(".iki") && path !== modelPath) {
      return sendStatus(response, 404, { error: "not found" });
    }
    const stats = file ? statSync(file, { throwIfNoEntry: false }) : undefined;
    if (!file || !stats?.isFile()) return sendStatus(response, 404, { error: "not found" });
    if (path === "/index.html") response.setHeader("Content-Security-Policy", AVATAR_POLICY);
    sendFile(request, response, file, stats, WEB_TYPES);
  };
}

function createVoice(environment, settings) {
  if (environment.MUSE_TTS_SERVER) return null;
  const { home, voiceEnabled: enabled, voiceDecoder: decoder } = settings;
  return new CpuVoiceEngine({ decoder, plan: () => launchPlan({ home, enabled, decoder, environment }) });
}

async function checkSpeech(voice) {
  const startedMs = performance.now();
  const wav = await voice.synthesize(SPEECH_CHECK_TEXT);
  return {
    durationSec: Number(wavDurationSeconds(wav).toFixed(2)),
    genSec: Number(((performance.now() - startedMs) / 1000).toFixed(2)),
  };
}

function readLimitedBody(request) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    let total = 0;
    request.on("data", (chunk) => {
      total += chunk.length;
      if (total <= MAX_SPEECH_BODY_BYTES) chunks.push(chunk);
    });
    request.on("end", () => {
      if (total > MAX_SPEECH_BODY_BYTES) rejectBody(new SayError(413, "본문이 너무 큽니다."));
      else resolveBody(Buffer.concat(chunks));
    });
    request.on("error", rejectBody);
  });
}

async function sendSynthesized(voice, request, response) {
  const { text, seed = 1 } = parseJsonObject(await readLimitedBody(request));
  if (typeof text !== "string" || text.trim() === "" || [...text].length > MAX_SPEECH_TEXT_LENGTH) {
    throw new SayError(400, `text는 1자부터 ${MAX_SPEECH_TEXT_LENGTH}자까지입니다.`);
  }
  if (!Number.isSafeInteger(seed)) throw new SayError(400, "seed는 정수여야 합니다.");
  if (!voice) throw new SayError(503, "이 방은 자체 음성 엔진을 쓰지 않습니다.");
  const wav = await voice.synthesize(text.trim(), seed);
  response.statusCode = 200;
  response.setHeader("Content-Type", "audio/wav");
  response.setHeader("Content-Length", wav.length);
  response.end(wav);
}

function speechHandler(voice) {
  const external = { state: "external", reason: "MUSE_TTS_SERVER의 음성 서버를 씁니다." };
  const actions = {
    "GET /speech/status": () => voice?.status() ?? external,
    "POST /speech/check": () => (voice ? checkSpeech(voice) : external),
    "POST /speech/reload": async () => {
      await voice?.reload();
      return voice?.status() ?? external;
    },
  };
  return async (request, response, pathname) => {
    const action = `${request.method} ${pathname}`;
    const synthesizing = action === "POST /speech/synthesize";
    if (!synthesizing && !Object.hasOwn(actions, action)) return sendStatus(response, 404, { error: "not found" });
    try {
      if (synthesizing) return await sendSynthesized(voice, request, response);
      request.resume();
      sendStatus(response, 200, await actions[action]());
    } catch (error) {
      console.error(`speech ${synthesizing ? "synthesize" : "check"} failed: ${error.message}`);
      sendStatus(response, error.status ?? 500, { error: error.message });
    }
  };
}

export function createRoomServer({
  environment,
  webRoot = DEFAULT_WEB_ROOT,
  instance = randomUUID(),
  now,
  report,
  voice: injectedVoice,
}) {
  const settings = loadSettings(environment);
  const { home } = settings;
  ensureDataHome(home);
  const voice = injectedVoice ?? createVoice(environment, settings);
  const handleSpeech = speechHandler(voice);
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
      tts: voice ?? undefined,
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
    if (pathname.startsWith("/speech/")) return void handleSpeech(request, response, pathname);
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

  voice?.start();

  async function stop() {
    await voice?.stop();
    await app.stop();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }

  return { server, settings, instance, voice, stop };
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
  const { server, settings, instance, voice, stop } = room;
  process.on("exit", () => voice?.killNow());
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
