import { createHash, randomBytes } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { extname, join } from "node:path";
import { constants as http2Constants } from "node:http2";
import { parseByteRange } from "../files.js";
import { PROBLEM_HEADER } from "./http-rules.js";

const MEDIA_PATH = /^\/(assets|home-clips|home-voice)\/(?!.*\.\.)[A-Za-z0-9_./-]+\.(mp4|webm|png|jpg|webp|wav|js|css)$/;
const BODY_FILE = /^[0-9a-f]{64}-[0-9a-f]{12}\.body$/;
const MEDIA_TYPES = {
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".wav": "audio/wav",
  ".js": "text/javascript",
  ".css": "text/css",
};
const CHUNK_BYTES = 64 * 1024;
export const DEFAULT_FRESH_MS = 10 * 60_000;

export const isCacheablePath = (url) => !url.includes("?") && MEDIA_PATH.test(url);

const keyOf = (path) => createHash("sha256").update(path).digest("hex");

function loadEntries(directory) {
  const entries = new Map();
  const keep = new Set();
  for (const name of readdirSync(directory).filter((file) => file.endsWith(".json"))) {
    try {
      const entry = JSON.parse(readFileSync(join(directory, name), "utf8"));
      if (
        typeof entry?.path !== "string" ||
        !isCacheablePath(entry.path) ||
        typeof entry.body !== "string" ||
        !BODY_FILE.test(entry.body) ||
        keyOf(entry.path) !== name.slice(0, -5)
      ) {
        continue;
      }
      const stat = lstatSync(join(directory, entry.body));
      if (stat.isSymbolicLink() || !stat.isFile() || stat.size !== entry.size) continue;
      entries.set(entry.path, { ...entry, validatedAt: 0, epoch: null });
      keep.add(name).add(entry.body);
    } catch {
      continue;
    }
  }
  for (const name of readdirSync(directory)) if (!keep.has(name)) rmSync(join(directory, name), { force: true });
  return entries;
}

function createProgress() {
  let waiters = [];
  const progress = { written: 0, done: false, failed: false };
  return Object.assign(progress, {
    wake() {
      const woken = waiters;
      waiters = [];
      for (const waiter of woken) waiter();
    },
    change: () => new Promise((resolve) => waiters.push(resolve)),
  });
}

async function writeChunk(response, chunk) {
  if (response.destroyed) return;
  if (response.write(chunk)) return;
  await new Promise((done) => {
    const settle = () => {
      response.removeListener("drain", settle);
      response.removeListener("close", settle);
      done();
    };
    response.on("drain", settle);
    response.on("close", settle);
  });
}

async function sendBody(response, source, handle, start, end) {
  const buffer = Buffer.alloc(CHUNK_BYTES);
  let position = start;
  while (position <= end && !response.destroyed) {
    const available = source.progress ? source.progress.written : source.size;
    if (position >= available) {
      if (source.progress?.failed || !source.progress || source.progress.done) return response.destroy();
      await source.progress.change();
      continue;
    }
    const length = Math.min(CHUNK_BYTES, end + 1 - position, available - position);
    const { bytesRead } = await handle.read(buffer, 0, length, position);
    if (bytesRead === 0) return response.destroy();
    position += bytesRead;
    await writeChunk(response, Buffer.from(buffer.subarray(0, bytesRead)));
  }
  if (!response.destroyed) response.end();
}

export function createMediaCache({ directory, limitBytes, freshMs = DEFAULT_FRESH_MS, now = Date.now, currentEpoch, requestUpstream }) {
  mkdirSync(directory, { recursive: true });
  const entries = loadEntries(directory);
  const refreshing = new Map();
  const filling = new Set();
  let generation = 0;

  function remove(path) {
    const entry = entries.get(path);
    if (!entry) return;
    entries.delete(path);
    rmSync(join(directory, `${keyOf(path)}.json`), { force: true });
    rmSync(join(directory, entry.body), { force: true });
  }

  function makeRoom(incomingBytes) {
    let total = incomingBytes;
    for (const source of filling) total += source.size;
    for (const entry of entries.values()) total += entry.size;
    const oldestFirst = [...entries.values()].sort((left, right) => left.usedAt - right.usedAt);
    for (const entry of oldestFirst) {
      if (total <= limitBytes) break;
      total -= entry.size;
      remove(entry.path);
    }
    return total <= limitBytes;
  }

  makeRoom(0);

  function writeRecord(entry) {
    const file = join(directory, `${keyOf(entry.path)}.json`);
    const { path, body, size, etag, type, usedAt } = entry;
    writeFileSync(`${file}.tmp`, JSON.stringify({ path, body, size, etag, type, usedAt }));
    renameSync(`${file}.tmp`, file);
  }

  async function startFill(path, stream, headers, epoch, filledAt) {
    const size = Number(headers["content-length"]);
    const body = `${keyOf(path)}-${randomBytes(6).toString("hex")}.body`;
    const source = { path, body, size, etag: headers.etag, type: headers["content-type"], stream, progress: createProgress() };
    filling.add(source);
    let file;
    try {
      file = await open(join(directory, body), "w");
    } catch (error) {
      filling.delete(source);
      refreshing.delete(path);
      source.progress.failed = true;
      source.progress.wake();
      stream.close(http2Constants.NGHTTP2_CANCEL);
      throw error;
    }

    const pump = async () => {
      let failed = false;
      try {
        for await (const chunk of stream) {
          if (filledAt !== generation || source.progress.written + chunk.length > size) {
            stream.close(http2Constants.NGHTTP2_CANCEL);
            throw new Error("oversized");
          }
          await file.write(chunk, 0, chunk.length, source.progress.written);
          source.progress.written += chunk.length;
          source.progress.wake();
        }
        if (filledAt !== generation || source.progress.written !== size || stream.rstCode !== http2Constants.NGHTTP2_NO_ERROR) {
          throw new Error("incomplete");
        }
        source.progress.done = true;
        const entry = { path, body, size, etag: source.etag, type: source.type, usedAt: now(), validatedAt: now(), epoch };
        const previous = entries.get(path);
        writeRecord(entry);
        entries.set(path, entry);
        if (previous) rmSync(join(directory, previous.body), { force: true });
      } catch {
        failed = true;
        source.progress.failed = true;
      } finally {
        filling.delete(source);
        if (filledAt === generation) refreshing.delete(path);
        source.progress.wake();
        await file.close();
        if (failed) rmSync(join(directory, body), { force: true });
      }
    };
    void pump();
    return source;
  }

  async function refresh(path) {
    const startedAt = generation;
    const known = entries.get(path);
    const epoch = currentEpoch();
    const { stream, headers } = await requestUpstream(path, known ? { "if-none-match": known.etag } : {});
    if (startedAt !== generation) {
      stream.close(http2Constants.NGHTTP2_CANCEL);
      return null;
    }
    const status = headers[":status"];
    if (status === 304 && known && entries.get(path) === known) {
      stream.resume();
      Object.assign(known, { validatedAt: now(), epoch });
      refreshing.delete(path);
      return known;
    }
    const size = Number(headers["content-length"]);
    const storable =
      status === 200 &&
      !headers[PROBLEM_HEADER] &&
      headers.etag &&
      headers["content-type"]?.split(";")[0] === MEDIA_TYPES[extname(path)] &&
      Number.isSafeInteger(size) &&
      size > 0 &&
      size <= limitBytes;
    if (status === 404 || (storable && known)) remove(path);
    if (!storable || !makeRoom(size)) {
      stream.close(http2Constants.NGHTTP2_CANCEL);
      refreshing.delete(path);
      return null;
    }
    return startFill(path, stream, headers, epoch, startedAt);
  }

  function lookup(path) {
    const entry = entries.get(path);
    const epoch = currentEpoch();
    if (entry && (epoch === null || (entry.epoch === epoch && now() - entry.validatedAt < freshMs))) return entry;
    if (epoch === null) return null;
    if (!refreshing.has(path)) {
      const pending = refresh(path).catch((error) => {
        refreshing.delete(path);
        throw error;
      });
      refreshing.set(path, pending);
    }
    return refreshing.get(path);
  }

  async function send(request, response, source) {
    source.usedAt = now();
    response.setHeader("Accept-Ranges", "bytes");
    response.setHeader("Cache-Control", "no-cache");
    response.setHeader("ETag", source.etag);
    if (request.headers["if-none-match"] === source.etag) {
      response.statusCode = 304;
      return response.end();
    }
    const rangeStillValid = request.headers["if-range"] === undefined || request.headers["if-range"] === source.etag;
    const range = rangeStillValid ? parseByteRange(request.headers.range, source.size) : "whole";
    if (range === "unsatisfiable") {
      response.statusCode = 416;
      response.setHeader("Content-Range", `bytes */${source.size}`);
      return response.end();
    }
    const { start, end } = range === "whole" ? { start: 0, end: source.size - 1 } : range;
    const handle = request.method === "HEAD" ? null : await open(join(directory, source.body), "r");
    try {
      response.statusCode = range === "whole" ? 200 : 206;
      response.setHeader("Content-Type", source.type);
      response.setHeader("Content-Length", end - start + 1);
      if (range !== "whole") response.setHeader("Content-Range", `bytes ${start}-${end}/${source.size}`);
      if (!handle) return response.end();
      response.flushHeaders();
      await sendBody(response, source, handle, start, end);
    } finally {
      await handle?.close();
    }
  }

  async function serve(request, response, path) {
    const source = await lookup(path);
    if (!source) return false;
    await send(request, response, source);
    return true;
  }

  function clear() {
    generation++;
    refreshing.clear();
    for (const source of filling) {
      source.progress.failed = true;
      source.progress.wake();
      source.stream?.close(http2Constants.NGHTTP2_CANCEL);
    }
    for (const path of [...entries.keys()]) remove(path);
  }

  const totalBytes = () => [...entries.values()].reduce((sum, { size }) => sum + size, 0);

  return { serve, clear, totalBytes, has: (path) => entries.has(path) };
}
