import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseJsonObject } from "./say.js";

const APP_ID = /^(?!(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$)[a-z][a-z0-9-]{0,31}$/;
const ROUTE_SEGMENT = /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/;
const MAX_STATE_BYTES = 1024 * 1024;
const MAX_ROUTE_BODY_BYTES = 12 * 1024 * 1024;
const METHODS = new Set(["GET", "HEAD", "POST", "OPTIONS"]);

export class AppError extends Error {
  constructor(status, message, details = {}) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

function createStore(file, app) {
  function read() {
    let bytes;
    try {
      bytes = readFileSync(file);
    } catch (error) {
      if (error.code === "ENOENT") return { revision: 0, updatedAt: null, data: app.initial() };
      throw error;
    }
    try {
      const snapshot = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
      if (!Number.isSafeInteger(snapshot?.revision) || snapshot.revision < 1 ||
          typeof snapshot.updatedAt !== "string" || !Number.isFinite(Date.parse(snapshot.updatedAt))) throw new Error();
      app.validate(snapshot.data);
      return snapshot;
    } catch {
      throw new AppError(500, "저장 파일을 읽을 수 없습니다. 원본을 보존했습니다.");
    }
  }

  function update(revision, transform) {
    if (!Number.isSafeInteger(revision) || revision < 0) throw new AppError(400, "revision이 필요합니다.");
    const current = read();
    if (current.revision !== revision) {
      throw new AppError(409, "데이터가 변경되었습니다.", { revision: current.revision });
    }
    const data = transform(current.data);
    app.validate(data);
    const snapshot = { revision: revision + 1, updatedAt: new Date().toISOString(), data };
    const text = JSON.stringify(snapshot);
    if (Buffer.byteLength(text) > MAX_STATE_BYTES) throw new AppError(413, "저장 용량을 초과했습니다.");
    mkdirSync(dirname(file), { recursive: true });
    const temporary = `${file}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temporary, text, { flag: "wx" });
      renameSync(temporary, file);
    } finally {
      rmSync(temporary, { force: true });
    }
    return snapshot;
  }

  return { read, update };
}

export function loadHomeApps(
  environment,
  modulesDirectory = fileURLToPath(new URL("./apps/", import.meta.url)),
  reportError = (id, error) => console.error(`home app ${id}: ${error instanceof Error ? error.message : String(error)}`),
) {
  const dataRoot = environment.MUSE_APPS_DIR
    ? resolve(environment.MUSE_APPS_DIR)
    : fileURLToPath(new URL("../../_shared/muse-avatar/apps/", import.meta.url));
  const apps = new Map();
  const stops = new Map();
  let stopped = false;

  async function load(name) {
    const id = name.slice(0, -3);
    try {
      const { default: app } = await import(pathToFileURL(join(modulesDirectory, name)).href);
      if (![app?.initial, app?.validate, app?.apply].every((method) => typeof method === "function")) {
        throw new TypeError("initial, validate and apply are required");
      }
      app.validate(app.initial());
      for (const hook of ["route", "start", "bodyLimit"]) {
        if (app[hook] !== undefined && typeof app[hook] !== "function") throw new TypeError(`invalid ${hook}`);
      }
      const directory = join(dataRoot, id);
      const store = createStore(join(directory, "data.json"), app);
      const context = { directory, ...store };
      const stop = await app.start?.(context);
      if (stop !== undefined && typeof stop !== "function") throw new TypeError("start must return a cleanup function");
      if (stop && stopped) await stop();
      else if (stop) stops.set(id, stop);
      return { app, context };
    } catch (error) {
      reportError(id, error);
      return null;
    }
  }

  const discovered = readdir(modulesDirectory, { withFileTypes: true }).then((entries) => {
    for (const entry of entries) {
      const { name } = entry;
      if (entry.isFile() && name.endsWith(".js") && APP_ID.test(name.slice(0, -3))) {
        apps.set(name.slice(0, -3), load(name));
      }
    }
  }, (error) => {
    if (error.code !== "ENOENT") reportError("registry", error);
  });

  async function handle(request, response, searchParams, { send, sendError, readBody, isUnknownHost }) {
    if (isUnknownHost(request)) return sendError(response, 403, "unknown host");
    const [id, ...path] = request.url.split("?")[0].split("/").slice(2);
    if (!APP_ID.test(id ?? "") || path.some((segment) => !ROUTE_SEGMENT.test(segment))) {
      return sendError(response, 400, "invalid app path");
    }
    const { method } = request;
    if (!METHODS.has(method)) {
      response.setHeader("Allow", "GET, HEAD, POST, OPTIONS");
      return sendError(response, 405, "method not allowed");
    }
    await discovered;
    const entry = await apps.get(id);
    async function respond(body) {
      if (!entry) return sendError(response, 404, "unknown app");
      if (method === "OPTIONS") return send(response, 204);
      const { app, context } = entry;
      try {
        if (path.length > 0) {
          const result = await app.route?.({ method, path, searchParams, body }, context);
          if (!result) return sendError(response, 404, "unknown app route");
          for (const [key, value] of Object.entries(result.headers ?? {})) response.setHeader(key, value);
          if (Buffer.isBuffer(result.body)) {
            response.statusCode = result.status ?? 200;
            return response.end(result.body);
          }
          return send(response, result.status ?? 200, result.body === undefined ? undefined : JSON.stringify(result.body));
        }
        let snapshot;
        if (method === "POST") {
          const { revision, ...action } = parseJsonObject(body);
          snapshot = context.update(revision, (data) => app.apply(data, action));
        } else {
          snapshot = context.read();
        }
        response.setHeader("X-App-Revision", String(snapshot.revision));
        send(response, 200, method === "HEAD" ? undefined : JSON.stringify(snapshot));
      } catch (error) {
        if (error instanceof AppError) {
          return send(response, error.status, JSON.stringify({ error: error.message, ...error.details }));
        }
        if (error?.status === 400) return sendError(response, 400, error.message);
        reportError(id, error);
        sendError(response, 500, "앱 요청을 처리하지 못했습니다.");
      }
    }
    if (method !== "POST") return respond(undefined);
    let limit;
    try {
      limit = path.length ? entry?.app.bodyLimit?.(path) : undefined;
      if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_ROUTE_BODY_BYTES)) {
        throw new TypeError("invalid app body limit");
      }
    } catch (error) {
      reportError(id, error);
      return sendError(response, 500, "앱 요청 한도를 확인하지 못했습니다.");
    }
    readBody(request, response, (body) => void respond(body), limit);
  }

  async function stop() {
    stopped = true;
    const cleanups = [...stops];
    stops.clear();
    await Promise.all(cleanups.map(async ([id, cleanup]) => {
      try {
        await cleanup();
      } catch (error) {
        reportError(id, error);
      }
    }));
  }

  return { handle, stop };
}
