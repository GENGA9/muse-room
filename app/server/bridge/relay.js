import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { connect as connectHttp2, constants as http2Constants } from "node:http2";
import { createServer as createTcpServer } from "node:net";
import { join } from "node:path";
import { createAccess } from "../room/access.js";
import {
  MAX_REQUEST_BYTES, METHODS, pickHeaders, PROBLEM_HEADER, REQUEST_HEADERS, requestPath, RESPONSE_HEADERS, ROOM_REFUSED,
} from "./http-rules.js";
import { createMediaCache, isCacheablePath } from "./media-cache.js";
import { noticePage, PAGE_POLICY, setupPage, WAIT_SCRIPT, waitingPage } from "./pages.js";
import {
  canonicalPublicKey, CONNECTION_WINDOW_BYTES, greetAsNas, loadIdentity, SESSION_MEMORY_MB, STREAM_WINDOW_BYTES,
  watchSession,
} from "./protocol.js";

export const SESSION_COOKIE = "muse_bridge";
export const SESSION_MS = 180 * 24 * 60 * 60_000;
export const MIN_VIEW_PASSWORD_LENGTH = 8;
export const DEFAULT_CACHE_LIMIT_BYTES = 1024 * 1024 * 1024;
const MAX_PENDING_HANDSHAKES = 4;
const MAX_TUNNEL_CONNECTIONS = 16;
const MAX_PAIR_BYTES = 4096;
const REPORT_EVERY_MS = 10_000;
const FRAME_POLICY = "frame-ancestors 'none'";
const HOST_HEADER = /^(\[[0-9a-fA-F:.]+\]|[A-Za-z0-9._-]+)(:\d{1,5})?$/;
const STATIC_PATH = /^\/(home\.html|index\.html|config\.json|home-scenes\.json|rig-v12\/muse\.iki)?$|^\/(assets|home-clips|home-voice)\//;
const BRIDGE_PAGES = new Set(["/__bridge/setup", "/__bridge/state", "/__bridge/wait.js"]);
const LOOPBACK = /^(127\.|::1$|::ffff:127\.)/;
const LOGIN_PAGE = {
  title: "뮤즈 룸 다리 로그인",
  heading: "뮤즈 룸",
  prompt: "NAS 설정에서 정한 보기 암호를 입력해 주세요.",
  label: "보기 암호",
  action: "/login",
};
const { NGHTTP2_CANCEL, NGHTTP2_NO_ERROR } = http2Constants;

export function normalizeHost(entry) {
  const text = String(entry).trim().toLowerCase();
  if (!text) return null;
  if (text.includes("://")) return URL.canParse(text) ? new URL(text).hostname : null;
  if (/^[0-9a-f]*:[0-9a-f]*:[0-9a-f:]*$/.test(text)) return `[${text}]`;
  return HOST_HEADER.exec(text)?.[1] ?? null;
}

function readOptional(file) {
  try {
    return readFileSync(file, "utf8").trim();
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

function replaceFile(file, content) {
  writeFileSync(`${file}.tmp`, content, { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
}

function sessionSecret(file) {
  try {
    writeFileSync(file, randomBytes(32).toString("hex"), { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  return readFileSync(file, "utf8").trim();
}

function createThrottledReport(report, now) {
  const lastAt = new Map();
  return (kind, message) => {
    if (now() - (lastAt.get(kind) ?? -Infinity) < REPORT_EVERY_MS) return;
    lastAt.set(kind, now());
    report(message);
  };
}

const wantsPage = (request) => request.method === "GET" && /\btext\/html\b/.test(request.headers.accept ?? "");

function sendHtml(response, status, html) {
  response.statusCode = status;
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  response.setHeader("Content-Security-Policy", [PAGE_POLICY, FRAME_POLICY]);
  response.end(html);
}

function sendJson(response, status, value) {
  response.statusCode = status;
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.end(JSON.stringify(value));
}

function setSecurityHeaders(response) {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("X-Frame-Options", "DENY");
  response.setHeader("Referrer-Policy", "same-origin");
  response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  response.setHeader("Content-Security-Policy", FRAME_POLICY);
}

export function createRelay({
  dataDirectory,
  viewPassword,
  hosts,
  cacheLimitBytes = DEFAULT_CACHE_LIMIT_BYTES,
  cacheFreshMs,
  now = Date.now,
  report = (message) => console.log(`${new Date().toISOString()} ${message}`),
  timings = {},
}) {
  mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
  const identity = loadIdentity(join(dataDirectory, "private.pem"), "nas");
  const museKeyFile = join(dataDirectory, "muse-key");
  const stateFile = join(dataDirectory, "state.json");
  const allowedHosts = new Set(hosts.map(normalizeHost).filter(Boolean));
  const password = viewPassword && viewPassword.length >= MIN_VIEW_PASSWORD_LENGTH ? viewPassword : null;
  const notify = createThrottledReport(report, now);

  let museKey = readOptional(museKeyFile);
  let lastConnectedAt = null;
  try {
    lastConnectedAt = JSON.parse(readFileSync(stateFile, "utf8")).lastConnectedAt ?? null;
  } catch {
    lastConnectedAt = null;
  }
  let tunnel = null;
  let epochs = 0;
  let pendingHandshakes = 0;
  let roomProblem = null;
  const tunnelSockets = new Set();

  function rememberContact() {
    lastConnectedAt = new Date(now()).toISOString();
    try {
      replaceFile(stateFile, JSON.stringify({ lastConnectedAt }));
    } catch (error) {
      notify("state", `상태를 저장하지 못했습니다 (${error.code ?? error.name})`);
    }
  }

  function adopt(socket) {
    const session = connectHttp2("http://muse.bridge", {
      createConnection: () => socket,
      settings: { initialWindowSize: STREAM_WINDOW_BYTES, enablePush: false },
      maxSessionMemory: SESSION_MEMORY_MB,
    });
    session.on("error", () => {});
    session.on("stream", (pushed) => {
      pushed.on("error", () => {});
      pushed.close(NGHTTP2_CANCEL);
    });
    session.once("connect", () => session.setLocalWindowSize(CONNECTION_WINDOW_BYTES));
    session.once("close", () => {
      if (tunnel?.session !== session) return;
      tunnel = null;
      rememberContact();
      report("뮤즈 쪽 연결이 끊겼습니다.");
    });
    watchSession(session, timings.ping);
    const previous = tunnel;
    tunnel = { session, epoch: ++epochs };
    previous?.session.destroy();
    roomProblem = null;
    rememberContact();
    report("뮤즈 쪽이 연결됐습니다.");
  }

  const tunnelServer = createTcpServer((socket) => {
    socket.on("error", () => {});
    tunnelSockets.add(socket);
    socket.once("close", () => tunnelSockets.delete(socket));
    if (pendingHandshakes >= MAX_PENDING_HANDSHAKES) return socket.destroy();
    pendingHandshakes++;
    socket.setNoDelay(true);
    socket.setKeepAlive(true, 30_000);
    const expectedKey = museKey;
    greetAsNas(socket, { identity, museKeyLine: expectedKey, timeoutMs: timings.handshakeTimeoutMs })
      .then(
        () => {
          if (!expectedKey || expectedKey !== museKey) {
            socket.destroy();
            notify("handshake", "터널 연결을 거절했습니다 (key-rotated)");
            return;
          }
          adopt(socket);
        },
        (error) => {
          socket.end();
          setTimeout(() => socket.destroy(), 200).unref();
          notify("handshake", `터널 연결을 거절했습니다 (${error.code ?? error.name})`);
        },
      )
      .finally(() => pendingHandshakes--);
  });
  tunnelServer.maxConnections = MAX_TUNNEL_CONNECTIONS;

  function requestUpstream(path, headers) {
    return new Promise((resolve, reject) => {
      if (!tunnel) return reject(new Error("offline"));
      const stream = tunnel.session.request({ ":method": "GET", ":path": path, ...headers }, { endStream: true });
      stream.on("error", reject);
      stream.once("close", () => reject(new Error("closed")));
      stream.once("response", (received) => resolve({ stream, headers: received }));
    });
  }

  const cache = createMediaCache({
    directory: join(dataDirectory, "cache"),
    limitBytes: cacheLimitBytes,
    freshMs: cacheFreshMs,
    now,
    currentEpoch: () => tunnel?.epoch ?? null,
    requestUpstream,
  });

  function unavailable(request, response) {
    if (response.headersSent) return response.destroy();
    if (wantsPage(request)) {
      return sendHtml(response, 503, waitingPage({ paired: Boolean(museKey), roomProblem: tunnel && roomProblem, lastConnectedAt }));
    }
    response.setHeader("Retry-After", "3");
    sendJson(response, 503, { error: "뮤즈 쪽이 연결되어 있지 않습니다." });
  }

  const problemName = (value) => (value === ROOM_REFUSED ? "refused" : "down");

  function forward(request, response) {
    if (Number(request.headers["content-length"] ?? 0) > MAX_REQUEST_BYTES) {
      return sendJson(response, 413, { error: "body too large" });
    }
    const hasBody = request.method === "POST";
    let stream;
    try {
      stream = tunnel.session.request(
        { ":method": request.method, ":path": request.url, ...pickHeaders(request.headers, REQUEST_HEADERS) },
        { endStream: !hasBody },
      );
    } catch {
      return unavailable(request, response);
    }
    stream.on("error", () => {});
    let expectedBytes = null;
    let sentBytes = 0;
    let answered = false;

    stream.once("response", (headers) => {
      answered = true;
      const status = headers[":status"];
      if (headers[PROBLEM_HEADER]) {
        roomProblem = problemName(headers[PROBLEM_HEADER]);
        stream.resume();
        return unavailable(request, response);
      }
      if (!Number.isInteger(status) || status < 200 || status > 599) {
        stream.close(NGHTTP2_CANCEL);
        return sendJson(response, 502, { error: "잘못된 응답을 받았습니다." });
      }
      roomProblem = null;
      try {
        for (const [name, value] of Object.entries(pickHeaders(headers, RESPONSE_HEADERS))) {
          response.setHeader(
            name,
            name === "content-security-policy" ? [...(Array.isArray(value) ? value : [value]), FRAME_POLICY] : value,
          );
        }
        const noBody = request.method === "HEAD" || status === 204 || status === 304;
        if (!noBody && headers["content-length"] !== undefined) {
          expectedBytes = Number(headers["content-length"]);
        }
        response.statusCode = status;
        response.flushHeaders();
        if (noBody) {
          stream.resume();
          return response.end();
        }
      } catch {
        stream.close(NGHTTP2_CANCEL);
        if (!response.headersSent) return sendJson(response, 502, { error: "잘못된 응답을 받았습니다." });
        return response.destroy();
      }
      stream.on("data", (chunk) => (sentBytes += chunk.length));
      stream.pipe(response, { end: false });
    });
    stream.once("close", () => {
      if (!answered) return unavailable(request, response);
      if (response.writableEnded || response.destroyed) return;
      const truncated = stream.rstCode !== NGHTTP2_NO_ERROR || (expectedBytes !== null && sentBytes < expectedBytes);
      if (truncated) response.destroy();
      else response.end();
    });
    response.once("close", () => {
      if (!stream.closed) stream.close(NGHTTP2_CANCEL);
    });
    if (!hasBody) return;
    let received = 0;
    request.on("data", (chunk) => {
      received += chunk.length;
      if (received > MAX_REQUEST_BYTES) response.destroy();
    });
    request.pipe(stream);
  }

  function probeRoom() {
    if (!tunnel) return Promise.resolve();
    return new Promise((done) => {
      let stream;
      try {
        stream = tunnel.session.request({ ":method": "GET", ":path": "/home-scenes.json" }, { endStream: true });
      } catch {
        return done();
      }
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (!stream.closed) stream.close(NGHTTP2_CANCEL);
        done();
      };
      const timer = setTimeout(finish, timings.probeTimeoutMs ?? 5000);
      stream.on("error", finish);
      stream.once("close", finish);
      stream.once("response", (headers) => {
        roomProblem = headers[PROBLEM_HEADER] ? problemName(headers[PROBLEM_HEADER]) : null;
        finish();
      });
    });
  }

  function sendSetup(response, status, notice, failed) {
    sendHtml(response, status, setupPage({
      nasKey: identity.publicLine,
      museKey,
      connected: Boolean(tunnel),
      lastConnectedAt,
      notice,
      failed,
    }));
  }

  function receivePair(request, response) {
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size <= MAX_PAIR_BYTES) chunks.push(chunk);
    });
    request.on("end", () => {
      if (size > MAX_PAIR_BYTES) return sendSetup(response, 413, "입력이 너무 깁니다.", true);
      const form = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
      let key;
      try {
        key = canonicalPublicKey(form.get("key"), "muse");
      } catch {
        return sendSetup(response, 400, "뮤즈 공개 키는 mbr1-muse: 로 시작하는 한 줄입니다.", true);
      }
      const replacing = museKey !== null && key !== museKey;
      if (replacing) {
        const confirmed = access.confirmPassword(request, form.get("password") ?? "");
        if (confirmed.status === 429) {
          response.setHeader("Retry-After", String(confirmed.retryAfter));
          return sendSetup(response, 429, "시도가 너무 많습니다. 10분 뒤에 다시 시도하세요.", true);
        }
        if (confirmed.status !== 200) return sendSetup(response, 403, "키를 바꾸려면 보기 암호를 맞게 입력해야 합니다.", true);
      }
      try {
        replaceFile(museKeyFile, `${key}\n`);
      } catch (error) {
        return sendSetup(response, 500, `저장하지 못했습니다 (${error.code ?? error.name}).`, true);
      }
      if (replacing) {
        tunnel?.session.destroy();
        cache.clear();
      }
      museKey = key;
      report("뮤즈 공개 키를 등록했습니다.");
      sendSetup(response, 200, "저장했습니다. 뮤즈가 켜져 있으면 곧 연결됩니다.", false);
    });
  }

  async function handleBridge(request, response, path) {
    const isRead = request.method === "GET" || request.method === "HEAD";
    if (path === "/__bridge/pair" && request.method === "POST") return receivePair(request, response);
    if (!isRead) return sendJson(response, 405, { error: "method not allowed" });
    if (path === "/__bridge/setup") return sendSetup(response, 200);
    if (path === "/__bridge/wait.js") {
      response.setHeader("Content-Type", "text/javascript; charset=utf-8");
      return response.end(WAIT_SCRIPT);
    }
    if (path === "/__bridge/state") {
      if (tunnel && roomProblem) await probeRoom();
      return sendJson(response, 200, {
        connected: Boolean(tunnel),
        paired: Boolean(museKey),
        lastConnectedAt,
        room: tunnel ? (roomProblem ?? "ok") : "unknown",
      });
    }
    sendJson(response, 404, { error: "not found" });
  }

  const hostOf = (header) => HOST_HEADER.exec(header ?? "")?.[1].toLowerCase() ?? null;

  function isOwnAddress(address, host) {
    if (typeof address !== "string" || !URL.canParse(address)) return false;
    const url = new URL(address);
    return ["http:", "https:"].includes(url.protocol) && url.host === String(host).toLowerCase() && allowedHosts.has(url.hostname);
  }

  const access = password && createAccess({
    password,
    secret: sessionSecret(join(dataDirectory, "session-secret")),
    publicOrigin: null,
    trustLoopback: false,
    allowHeaderAuth: false,
    now,
    report: (message) => notify("origin", message),
    acceptsOrigin: (request) => isOwnAddress(request.headers.origin, request.headers.host),
    cookieName: SESSION_COOKIE,
    sessionMs: SESSION_MS,
    page: LOGIN_PAGE,
  });

  function comesFromOtherSite({ method, headers }) {
    const site = headers["sec-fetch-site"];
    if (site !== "cross-site" && site !== "same-site") return false;
    return !(method === "GET" && headers["sec-fetch-mode"] === "navigate" && headers["sec-fetch-dest"] === "document");
  }

  function showsOwnOrigin({ headers }) {
    if (headers.origin !== undefined) return true;
    if (["same-origin", "none"].includes(headers["sec-fetch-site"])) return true;
    return isOwnAddress(headers.referer, headers.host);
  }

  async function route(request, response) {
    setSecurityHeaders(response);
    if (request.url === "/healthz" && LOOPBACK.test(request.socket.remoteAddress ?? "")) {
      return sendJson(response, 200, { app: "muse-bridge", connected: Boolean(tunnel) });
    }
    const host = hostOf(request.headers.host);
    if (!host || !allowedHosts.has(host)) {
      notify("host", `허용 목록에 없는 주소로 들어온 요청을 거절했습니다: ${JSON.stringify(host)}`);
      return sendHtml(response, 403, noticePage("이 주소는 허용 목록에 없습니다", [
        `받은 주소: ${host ?? "(읽을 수 없음)"}`,
        "NAS에 올린 settings.json 의 hosts 에 이 주소를 넣고 컨테이너를 다시 시작하세요.",
      ]));
    }
    if (!access) {
      return sendHtml(response, 503, noticePage("보기 암호를 먼저 정하세요", [
        `NAS에 올린 settings.json 의 viewPassword 에 ${MIN_VIEW_PASSWORD_LENGTH}자 이상의 암호를 적고 컨테이너를 다시 시작하세요.`,
      ]));
    }
    const path = requestPath(request.url);
    if (path === null) return sendJson(response, 400, { error: "invalid path" });
    if (comesFromOtherSite(request)) return sendJson(response, 403, { error: "다른 사이트에서 보낸 요청은 받지 않습니다." });
    if (path === "/login") return access.handleLogin(request, response);
    const isRead = request.method === "GET" || request.method === "HEAD";
    const isStaticRead = isRead && (STATIC_PATH.test(path) || BRIDGE_PAGES.has(path));
    const verdict = access.check(request, { isStaticRead });
    if (verdict.status) return access.deny(request, response, verdict);
    if (!isStaticRead && verdict.via === "session" && !showsOwnOrigin(request)) {
      return sendJson(response, 403, { error: "이 뮤즈 룸의 화면에서 보낸 요청만 받습니다." });
    }
    if (path.startsWith("/__bridge/")) return handleBridge(request, response, path);
    if (path === "/healthz") return sendJson(response, 404, { error: "not found" });
    if (!METHODS.has(request.method)) {
      response.setHeader("Allow", "GET, HEAD, POST");
      return sendJson(response, 405, { error: "method not allowed" });
    }
    if (isRead && isCacheablePath(request.url)) {
      try {
        if (await cache.serve(request, response, path)) return;
      } catch (error) {
        notify("cache", `영상 저장소를 쓰지 못했습니다 (${error.code ?? error.message})`);
        if (response.headersSent) return response.destroy();
      }
    }
    if (!tunnel) return unavailable(request, response);
    forward(request, response);
  }

  const viewServer = createHttpServer((request, response) => {
    response.on("error", () => {});
    route(request, response).catch((error) => {
      console.error(`bridge request failed: ${error.message}`);
      if (!response.headersSent) sendJson(response, 500, { error: "요청을 처리하지 못했습니다." });
      else response.destroy();
    });
  });
  viewServer.on("upgrade", (request, socket) => socket.destroy());
  viewServer.on("connect", (request, socket) => socket.destroy());

  async function stop() {
    tunnel?.session.destroy();
    for (const socket of tunnelSockets) socket.destroy();
    viewServer.closeAllConnections();
    await Promise.all([viewServer, tunnelServer].map((server) => new Promise((done) => server.close(done))));
  }

  return {
    viewServer,
    tunnelServer,
    publicKey: identity.publicLine,
    cache,
    hasPassword: Boolean(password),
    hosts: [...allowedHosts],
    isConnected: () => Boolean(tunnel),
    dropTunnel: () => tunnel?.session.destroy(),
    stop,
  };
}
