import { createServer as createHttp2Server, constants as http2Constants } from "node:http2";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { connect as tcpConnect } from "node:net";
import {
  METHODS, pickHeaders, PROBLEM_HEADER, REQUEST_HEADERS, requestPath, RESPONSE_HEADERS, ROOM_DOWN, ROOM_REFUSED,
} from "./http-rules.js";
import {
  CONNECTION_WINDOW_BYTES, greetAsMuse, HandshakeError, SESSION_MEMORY_MB, STREAM_WINDOW_BYTES, watchSession,
} from "./protocol.js";

const ROOM_HOST = "127.0.0.1";
const BLOCKED_PATHS = new Set(["/login", "/healthz"]);
const { NGHTTP2_INTERNAL_ERROR } = http2Constants;

export const DEFAULT_TIMINGS = {
  connectTimeoutMs: 5 * 60_000,
  firstRetryMs: 1000,
  maxRetryMs: 30_000,
  stableAfterMs: 10_000,
  roomRefusedPauseMs: 30_000,
};

export class ConnectError extends Error {
  constructor(code, status) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

export function proxyFromEnvironment(environment, proxyPort) {
  const override = environment.MUSE_BRIDGE_PROXY;
  const raw = (override !== undefined ? override : environment.HTTPS_PROXY || environment.https_proxy)?.trim();
  if (!raw || raw === "none") return null;
  const text = raw.includes("://") ? raw : `http://${raw}`;
  if (!URL.canParse(text)) throw new ConnectError("invalid-proxy");
  const url = new URL(text);
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new ConnectError("invalid-proxy");
  if (override === undefined && proxyPort) url.port = String(proxyPort);
  return url;
}

const bareHost = (hostname) => hostname.replace(/^\[|\]$/g, "");

function proxyCredentials({ username, password }) {
  if (!username && !password) return {};
  try {
    const pair = `${decodeURIComponent(username)}:${decodeURIComponent(password)}`;
    return { "Proxy-Authorization": `Basic ${Buffer.from(pair).toString("base64")}` };
  } catch {
    throw new ConnectError("invalid-proxy");
  }
}

function openDirect({ host, port }, timeoutMs, signal) {
  return new Promise((resolve, reject) => {
    const socket = tcpConnect({ host, port });
    const timer = setTimeout(() => socket.destroy(new ConnectError("connect-timeout")), timeoutMs);
    const abort = () => socket.destroy(new ConnectError("stopped"));
    const settle = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    };
    signal?.addEventListener("abort", abort);
    socket.once("connect", () => {
      settle();
      socket.removeAllListeners("error");
      resolve(socket);
    });
    socket.once("error", (error) => {
      settle();
      reject(error instanceof ConnectError ? error : new ConnectError(error.code ?? "connect-failed"));
    });
  });
}

function openThroughProxy({ host, port }, proxy, timeoutMs, signal) {
  return new Promise((resolve, reject) => {
    const authority = `${host.includes(":") ? `[${host}]` : host}:${port}`;
    const send = proxy.protocol === "https:" ? httpsRequest : httpRequest;
    const request = send({
      host: bareHost(proxy.hostname),
      port: proxy.port || (proxy.protocol === "https:" ? 443 : 80),
      method: "CONNECT",
      path: authority,
      headers: { Host: authority, ...proxyCredentials(proxy) },
      agent: false,
    });
    const timer = setTimeout(() => request.destroy(new ConnectError("proxy-timeout")), timeoutMs);
    const abort = () => request.destroy(new ConnectError("stopped"));
    const settle = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    };
    signal?.addEventListener("abort", abort);
    request.once("connect", (response, socket, head) => {
      settle();
      if (response.statusCode !== 200) {
        socket.destroy();
        return reject(new ConnectError("proxy-status", response.statusCode));
      }
      socket.pause();
      if (head.length) socket.unshift(head);
      resolve(socket);
    });
    request.once("error", (error) => {
      settle();
      reject(error instanceof ConnectError ? error : new ConnectError(error.code ?? "proxy-failed"));
    });
    request.end();
  });
}

export function openChannel(target, { proxy, timeoutMs, signal }) {
  return proxy ? openThroughProxy(target, proxy, timeoutMs, signal) : openDirect(target, timeoutMs, signal);
}

function reply(stream, status, headers = {}) {
  if (stream.destroyed || stream.headersSent) return;
  stream.respond({ ":status": status, ...headers }, { endStream: true });
}

export function createForwarder({ roomTarget, pauseMs = DEFAULT_TIMINGS.roomRefusedPauseMs }) {
  let refusedUntil = 0;

  return function forward(stream, headers) {
    stream.on("error", () => {});
    const method = headers[":method"];
    const url = headers[":path"];
    const path = requestPath(url);
    if (!METHODS.has(method) || path === null || BLOCKED_PATHS.has(path)) return reply(stream, 403);
    if (Date.now() < refusedUntil) return reply(stream, 502, { [PROBLEM_HEADER]: ROOM_REFUSED });

    let outgoing;
    try {
      const { port, password } = roomTarget();
      outgoing = httpRequest({
        host: ROOM_HOST,
        port,
        method,
        path: url,
        agent: false,
        headers: {
          ...pickHeaders(headers, REQUEST_HEADERS),
          ...(password && { authorization: `Bearer ${password}` }),
        },
      });
    } catch (error) {
      console.error(`bridge: 방 요청을 만들지 못했습니다 (${error.code ?? error.name})`);
      return reply(stream, 502, { [PROBLEM_HEADER]: ROOM_DOWN });
    }

    let answered = false;
    outgoing.once("response", (response) => {
      answered = true;
      if (response.statusCode === 401) {
        refusedUntil = Date.now() + pauseMs;
        response.resume();
        console.error("bridge: 방 서버가 암호를 거절했습니다. 방을 다시 켜세요 (bash install.sh).");
        return reply(stream, 502, { [PROBLEM_HEADER]: ROOM_REFUSED });
      }
      if (stream.destroyed) return response.destroy();
      stream.respond({ ":status": response.statusCode, ...pickHeaders(response.headers, RESPONSE_HEADERS) });
      response.on("error", () => {});
      response.once("close", () => {
        if (!response.complete && !stream.destroyed) stream.close(NGHTTP2_INTERNAL_ERROR);
      });
      response.pipe(stream);
    });
    outgoing.on("error", () => {
      if (stream.destroyed) return;
      if (!answered) reply(stream, 502, { [PROBLEM_HEADER]: ROOM_DOWN });
    });
    stream.once("close", () => outgoing.destroy());
    if (method === "POST") stream.pipe(outgoing);
    else outgoing.end();
  };
}

function problemOf(error) {
  if (error instanceof HandshakeError) return { code: `handshake-${error.code}` };
  if (error instanceof ConnectError) return { code: error.code, status: error.status };
  return { code: error.code ?? "unexpected" };
}

export function createSender({
  identity, nasKeyLine, target, readProxy, roomTarget, onState = () => {}, timings: overrides = {},
}) {
  const timings = { ...DEFAULT_TIMINGS, ...overrides };
  const stopping = new AbortController();
  const h2 = createHttp2Server({
    settings: { initialWindowSize: STREAM_WINDOW_BYTES },
    maxSessionMemory: SESSION_MEMORY_MB,
  });
  h2.on("stream", createForwarder({ roomTarget, pauseMs: timings.roomRefusedPauseMs }));
  h2.on("sessionError", () => {});
  h2.on("session", (session) => {
    session.setLocalWindowSize(CONNECTION_WINDOW_BYTES);
    session.on("error", () => {});
    watchSession(session, timings.ping);
  });

  let current = null;
  let wake = null;

  const pause = (ms) =>
    new Promise((done) => {
      const timer = setTimeout(done, ms);
      wake = () => {
        clearTimeout(timer);
        done();
      };
    });

  async function connectOnce() {
    const socket = await openChannel(target, {
      proxy: readProxy(),
      timeoutMs: timings.connectTimeoutMs,
      signal: stopping.signal,
    });
    current = socket;
    socket.on("error", () => {});
    socket.setNoDelay(true);
    socket.setKeepAlive(true, 30_000);
    const closed = new Promise((done) => socket.once("close", done));
    try {
      await greetAsMuse(socket, { identity, nasKeyLine, timeoutMs: timings.handshakeTimeoutMs });
    } catch (error) {
      socket.destroy();
      throw error;
    }
    onState({ state: "connected", problem: null });
    const connectedAt = Date.now();
    h2.emit("connection", socket);
    await closed;
    return Date.now() - connectedAt;
  }

  async function run() {
    let failures = 0;
    while (!stopping.signal.aborted) {
      let problem = { code: "disconnected" };
      onState({ state: "connecting" });
      try {
        if ((await connectOnce()) >= timings.stableAfterMs) failures = 0;
      } catch (error) {
        problem = problemOf(error);
      }
      if (stopping.signal.aborted) break;
      const retryMs = Math.min(timings.maxRetryMs, timings.firstRetryMs * 2 ** Math.min(failures, 10));
      failures++;
      onState({ state: "waiting", problem, retryMs });
      await pause(retryMs);
    }
    onState({ state: "stopped", problem: null });
  }

  const running = run();

  return {
    async stop() {
      stopping.abort();
      current?.destroy();
      wake?.();
      await running;
    },
  };
}
