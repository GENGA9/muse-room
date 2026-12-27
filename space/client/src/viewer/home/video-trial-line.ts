// @ts-nocheck
import { type FileOrigin, originOf } from "./clip-supply";

const READ_MS = 2500;
const ANSWER_LIMIT_MS = 6000;
const SHORTEST_READ_MS = 20;
const WHOLE_FILE_LIMIT_MS = 5000;

export interface LineReading {
  origin: FileOrigin | undefined;
  readable: boolean;
  firstByteMs: number | null;
  ranged: boolean | null;
  megabitsPerSecond: number | null;
  bytes: number;
  fileBytes: number | null;
  packed: string | null;
}

function fileBytesOf({ headers, status }: Response): number | null {
  const total = status === 206 ? headers.get("Content-Range")?.split("/")[1] : headers.get("Content-Length");
  const bytes = Number(total);
  return Number.isFinite(bytes) && bytes > 0 ? bytes : null;
}

function limited(signal: AbortSignal, ms: number): { signal: AbortSignal; stop(): void } {
  const limit = new AbortController();
  const stop = () => limit.abort();
  const timer = window.setTimeout(stop, ms);
  signal.addEventListener("abort", stop, { once: true });
  return {
    signal: limit.signal,
    stop: () => {
      window.clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      stop();
    },
  };
}

async function readSpeed(body: ReadableStream<Uint8Array<ArrayBuffer>>): Promise<{ bytes: number; ms: number; whole: Blob | null }> {
  const reader = body.getReader();
  const startedAt = performance.now();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let bytes = 0;
  let lastAt = startedAt;
  let whole: Blob | null = null;
  try {
    let read = await reader.read();
    for (; !read.done && lastAt - startedAt < READ_MS; read = await reader.read()) {
      chunks.push(read.value);
      bytes += read.value.length;
      lastAt = performance.now();
    }
    if (read.done && bytes > 0) whole = new Blob(chunks, { type: "video/mp4" });
  } catch {
    return { bytes, ms: lastAt - startedAt, whole };
  }
  return { bytes, ms: lastAt - startedAt, whole };
}

async function askWithRange(url: string, signal: AbortSignal): Promise<{ response: Response; asksRange: boolean }> {
  try {
    return { response: await fetch(url, { headers: { Range: "bytes=0-" }, cache: "no-store", signal }), asksRange: true };
  } catch {
    signal.throwIfAborted();
    return { response: await fetch(url, { cache: "no-store", signal }), asksRange: false };
  }
}

async function answerTime(url: string, signal: AbortSignal): Promise<number | null> {
  const request = limited(signal, ANSWER_LIMIT_MS);
  const askedAt = performance.now();
  try {
    await fetch(url, { mode: "no-cors", cache: "no-store", signal: request.signal });
    return performance.now() - askedAt;
  } catch {
    return null;
  } finally {
    request.stop();
  }
}

export async function downloadWhole(url: string, signal: AbortSignal): Promise<Blob | null> {
  const request = limited(signal, WHOLE_FILE_LIMIT_MS);
  try {
    const response = await fetch(url, { cache: "no-store", signal: request.signal });
    if (!response.ok) return null;
    const bytes = await response.arrayBuffer();
    return bytes.byteLength > 0 ? new Blob([bytes], { type: "video/mp4" }) : null;
  } catch {
    signal.throwIfAborted();
    return null;
  } finally {
    request.stop();
  }
}

export async function probeLine(url: string, signal: AbortSignal, onWhole?: (file: Blob) => void): Promise<LineReading> {
  const origin = originOf(url);
  const request = limited(signal, ANSWER_LIMIT_MS);
  const askedAt = performance.now();
  try {
    const { response, asksRange } = await askWithRange(url, request.signal);
    const firstByteMs = performance.now() - askedAt;
    const known = { origin, firstByteMs, ranged: asksRange ? response.status === 206 : null, fileBytes: fileBytesOf(response), packed: response.headers.get("Content-Encoding") };
    if (!response.ok || !response.body) return { ...known, readable: false, megabitsPerSecond: null, bytes: 0 };
    const { bytes, ms, whole } = await readSpeed(response.body);
    if (whole) onWhole?.(whole);
    return { ...known, readable: true, bytes, megabitsPerSecond: bytes > 0 && ms >= SHORTEST_READ_MS ? (bytes * 8) / 1000 / ms : null };
  } catch {
    signal.throwIfAborted();
    const firstByteMs = await answerTime(url, signal);
    signal.throwIfAborted();
    return { origin, readable: false, firstByteMs, ranged: null, megabitsPerSecond: null, bytes: 0, fileBytes: null, packed: null };
  } finally {
    request.stop();
  }
}
