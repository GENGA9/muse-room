// @ts-nocheck
import { type FileOrigin, originOf } from "./clip-supply";

const READ_MS = 2500;
const ANSWER_LIMIT_MS = 6000;
const SHORTEST_READ_MS = 20;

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

async function readSpeed(body: ReadableStream<Uint8Array>): Promise<{ bytes: number; ms: number }> {
  const reader = body.getReader();
  const startedAt = performance.now();
  let bytes = 0;
  let lastAt = startedAt;
  try {
    for (let read = await reader.read(); !read.done && lastAt - startedAt < READ_MS; read = await reader.read()) {
      bytes += read.value.length;
      lastAt = performance.now();
    }
  } catch {
    return { bytes, ms: lastAt - startedAt };
  }
  return { bytes, ms: lastAt - startedAt };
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

export async function probeLine(url: string, signal: AbortSignal): Promise<LineReading> {
  const origin = originOf(url);
  const request = limited(signal, ANSWER_LIMIT_MS);
  const askedAt = performance.now();
  try {
    const { response, asksRange } = await askWithRange(url, request.signal);
    const firstByteMs = performance.now() - askedAt;
    const known = { origin, firstByteMs, ranged: asksRange ? response.status === 206 : null, fileBytes: fileBytesOf(response), packed: response.headers.get("Content-Encoding") };
    if (!response.ok || !response.body) return { ...known, readable: false, megabitsPerSecond: null, bytes: 0 };
    const { bytes, ms } = await readSpeed(response.body);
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
