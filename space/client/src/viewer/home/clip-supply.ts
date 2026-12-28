// @ts-nocheck
import { byteText } from "./byte-text";

export const RELOAD_DELAYS_MS = [500, 2000];
export const SILENT_DOWNLOAD_MS = 10_000;

const SAMPLE_ENTRY_OFFSET = 16;
const WHOLE_FILE_DELAYS_MS = [500, 2000, 5000];
const SPEED_WINDOW_MS = 3000;
const SHORTEST_SPEED_WINDOW_MS = 250;
const FOLD_BYTES = 1_000_000;
const NETWORK_ERROR_CODE = "2";
const PASSING_STATUSES: ReadonlySet<number> = new Set([408, 429]);
const HIDDEN_ORIGIN = "null";
const PLACELESS_PROTOCOLS: ReadonlySet<string> = new Set(["about:", "blob:", "data:", "file:", "javascript:"]);

export interface ReadFailure {
  code: string;
  tag: string | null;
}

export type DetourKind = "elsewhere" | "unreadable" | "cutOff" | "broken" | "stalled";

export interface Detour {
  kind: DetourKind;
  detail: string | null;
}

export interface SupplyHost {
  signal: AbortSignal;
  inTurn(work: () => Promise<void>): void;
  onRetrying(): void;
  onReloaded(substitute: ReadFailure | null): void;
  onGaveUp(failure: ReadFailure, lostConnection: boolean): void;
}

export interface WholeFileHost {
  meter: DownloadMeter;
  onSettled(): void;
  onSized?(): void;
}

export class DownloadMeter {
  private received: { at: number; bytes: number }[] = [];

  note(bytes: number): void {
    const now = performance.now();
    this.received = [...this.received.filter(({ at }) => now - at < SPEED_WINDOW_MS), { at: now, bytes }];
  }

  msFor(bytes: number): number | null {
    const now = performance.now();
    const recent = this.received.filter(({ at }) => now - at < SPEED_WINDOW_MS);
    const total = recent.reduce((sum, chunk) => sum + chunk.bytes, 0);
    if (total === 0) return null;
    return (bytes * Math.max(now - recent[0].at, SHORTEST_SPEED_WINDOW_MS)) / total;
  }
}

function textAt(bytes: Uint8Array, at: number): string {
  return byteText(bytes.subarray(at, at + 4));
}

export function relabelInBandH264(bytes: Uint8Array): string | null {
  for (let at = bytes.indexOf(0x73); at >= 0; at = bytes.indexOf(0x73, at + 1)) {
    if (textAt(bytes, at) !== "stsd") continue;
    const entry = at + SAMPLE_ENTRY_OFFSET;
    const tag = textAt(bytes, entry);
    if (tag === "avc3") bytes[entry + 3] = "1".charCodeAt(0);
    return tag;
  }
  return null;
}

const mayPass = (status: number): boolean => status >= 500 || PASSING_STATUSES.has(status);

export interface FileOrigin {
  scheme: string;
  own: boolean;
}

function isSamePlace(address: URL, page: URL): boolean {
  if (address.origin !== HIDDEN_ORIGIN || page.origin !== HIDDEN_ORIGIN) return address.origin === page.origin;
  return !PLACELESS_PROTOCOLS.has(address.protocol) && address.protocol === page.protocol && address.host === page.host;
}

export function originOf(url: string): FileOrigin | undefined {
  if (typeof location === "undefined") return undefined;
  const address = new URL(url, location.href);
  return { scheme: address.protocol.replace(":", ""), own: isSamePlace(address, new URL(location.href)) };
}

function isBundledAsset(url: string): boolean {
  const origin = originOf(url);
  return origin !== undefined && origin.own && !PLACELESS_PROTOCOLS.has(`${origin.scheme}:`);
}

class Unanswered extends Error {
  constructor(status: number) {
    super(`HTTP ${status}`);
  }
}

function describeMiss(error: unknown): string | null {
  if (error instanceof Unanswered) return error.message;
  return error instanceof Error ? error.name : null;
}

export type Supply = { [Member in keyof ClipSupply]: ClipSupply[Member] };

export class ClipSupply {
  private started = false;
  private waiting = false;
  private reloads = 0;
  private fellBack = false;
  private failure: ReadFailure = { code: "", tag: null };
  private objectUrl: string | null = null;
  private timer: number | undefined;
  private readonly lifetime = new AbortController();
  private attempt: AbortController | null = null;
  private round = 0;
  private chunks: Uint8Array<ArrayBuffer>[] = [];
  private looseBytes = 0;
  private folded: Blob[] = [];
  private receivedBytes = 0;
  private totalBytes: number | null = null;
  private mostReceivedBytes = 0;
  private keptBytes = 0;
  private whole = false;
  private direct = false;
  private cutOff = false;
  private reason: Detour | null = null;
  private wantsSource = false;
  private reconnects = 0;
  private sourceReady!: Promise<void>;
  private announceSource = () => {};

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly url: string,
    private readonly host: SupplyHost,
    private readonly wholeFile: WholeFileHost | null = null,
  ) {
    this.awaitSource();
    host.signal.addEventListener("abort", () => this.dispose(), { once: true });
  }

  get fetchesWhole(): boolean {
    return this.wholeFile !== null && isBundledAsset(this.url);
  }

  get origin(): FileOrigin | undefined {
    return originOf(this.url);
  }

  get begun(): boolean {
    return this.started;
  }

  get arrived(): boolean {
    return this.whole;
  }

  get readsDirectly(): boolean {
    return this.direct;
  }

  get isCutOff(): boolean {
    return this.cutOff;
  }

  get playsHeld(): boolean {
    return this.objectUrl !== null && this.video.src === this.objectUrl;
  }

  get detour(): Detour | null {
    if (!this.wholeFile || !this.started || this.playsHeld) return null;
    return this.direct || this.video.src === this.url ? this.reason : null;
  }

  get isRetrying(): boolean {
    return this.waiting;
  }

  get canUnlock(): boolean {
    return this.direct || (this.whole && this.wantsSource);
  }

  get bytesLeft(): number | null {
    if (this.whole) return 0;
    if (this.direct) return null;
    return this.totalBytes === null ? null : this.totalBytes - this.receivedBytes;
  }

  get size(): number | null {
    return this.totalBytes ?? (this.mostReceivedBytes || null);
  }

  get heldBytes(): number {
    return this.objectUrl ? this.keptBytes : this.receivedBytes;
  }

  get reservedBytes(): number {
    if (this.objectUrl) return this.keptBytes;
    return this.started && !this.direct ? (this.totalBytes ?? this.receivedBytes) : 0;
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    if (this.wholeFile && this.fetchesWhole) return void this.fetchWhole(this.wholeFile);
    this.reason = { kind: "elsewhere", detail: null };
    this.readDirectly();
    if (this.wholeFile) queueMicrotask(this.wholeFile.onSettled);
  }

  adopt(file: Blob): void {
    if (this.started) return;
    this.started = true;
    this.whole = true;
    this.keep(file);
  }

  connect(): Promise<void> {
    this.wantsSource = true;
    this.start();
    const address = this.objectUrl ?? (this.direct ? this.url : null);
    if (address && (!this.video.src || this.mayReturnToFile)) this.useSource(address);
    return this.sourceReady;
  }

  disconnect(): boolean {
    const keepsFile = this.whole && this.objectUrl !== null && !this.waiting;
    if (!this.video.src || !(this.direct || keepsFile)) return false;
    if (this.direct) this.forgetTries();
    this.emptyVideo();
    return true;
  }

  reconnect(): void {
    if (this.waiting || !this.video.src) return;
    const file = this.reconnects++ % 2 === 0 ? this.objectUrl : null;
    if (this.whole && !file) this.reason = { kind: "stalled", detail: null };
    this.video.src = file ?? this.url;
  }

  failed(code: string): void {
    if (!this.started || this.waiting || this.lifetime.signal.aborted) return;
    if (this.wholeFile && this.direct && !this.video.src) return;
    if (this.fellBack) return this.host.onGaveUp(this.failure, false);
    this.waiting = true;
    this.failure = { code, tag: null };
    this.host.onRetrying();
    const delay = RELOAD_DELAYS_MS[this.reloads];
    if (delay !== undefined) {
      const file = this.whole && this.reloads === 0 ? this.objectUrl : null;
      if (this.whole && !file) this.reason = { kind: "broken", detail: code || null };
      this.reloads++;
      this.later(delay, () => this.load(file ?? this.url, null));
    } else if (code !== "timeout" && isBundledAsset(this.url)) {
      this.host.inTurn(() => this.fallBack());
    } else {
      this.giveUp(code === "timeout" || code === NETWORK_ERROR_CODE);
    }
  }

  release(): void {
    this.attempt?.abort();
    this.forgetTries();
    this.forgetBytes();
    this.started = false;
    this.whole = false;
    this.direct = false;
    this.cutOff = false;
    this.reason = null;
    this.reconnects = 0;
    this.announceSource();
    this.awaitSource();
    this.emptyVideo();
  }

  dispose(): void {
    this.lifetime.abort();
    window.clearTimeout(this.timer);
    this.forgetBytes();
    this.keep(null);
  }

  private get mayReturnToFile(): boolean {
    return this.whole && !this.waiting && this.video.paused && this.detour?.kind === "stalled";
  }

  private forgetTries(): void {
    this.round++;
    window.clearTimeout(this.timer);
    this.keep(null);
    this.waiting = false;
    this.fellBack = false;
    this.wantsSource = false;
    this.reloads = 0;
  }

  private emptyVideo(): void {
    this.video.pause();
    if (!this.video.src) return;
    this.video.removeAttribute("src");
    this.video.load();
  }

  private awaitSource(): void {
    this.sourceReady = new Promise((resolve) => (this.announceSource = resolve));
  }

  private keep(blob: Blob | null): void {
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.objectUrl = blob && URL.createObjectURL(blob);
    this.keptBytes = blob?.size ?? 0;
  }

  private forgetBytes(): void {
    this.mostReceivedBytes = Math.max(this.mostReceivedBytes, this.receivedBytes);
    this.chunks = [];
    this.looseBytes = 0;
    this.folded = [];
    this.receivedBytes = 0;
  }

  private take(chunk: Uint8Array<ArrayBuffer>): void {
    this.chunks.push(chunk);
    this.looseBytes += chunk.length;
    this.receivedBytes += chunk.length;
    if (this.looseBytes >= FOLD_BYTES) this.fold();
  }

  private fold(): void {
    if (this.chunks.length > 0) this.folded.push(new Blob(this.chunks));
    this.chunks = [];
    this.looseBytes = 0;
  }

  private useSource(address: string): void {
    this.video.src = address;
    this.announceSource();
  }

  private readDirectly(): void {
    this.direct = true;
    if (this.wantsSource || !this.wholeFile) this.useSource(this.url);
  }

  private async fetchWhole({ meter, onSettled, onSized }: WholeFileHost): Promise<void> {
    const { round } = this;
    const dropped = () => this.lifetime.signal.aborted || round !== this.round;
    let failures = 0;
    let miss: string | null = null;
    const mayTryAgain = () => failures <= (this.receivedBytes === 0 ? 1 : WHOLE_FILE_DELAYS_MS.length);
    while (!this.whole && mayTryAgain()) {
      const before = this.receivedBytes;
      try {
        await this.fetchRest(meter, () => {
          onSized?.();
          return !dropped();
        });
        if (dropped()) return;
        this.whole = true;
      } catch (error) {
        if (dropped()) return;
        miss = describeMiss(error);
        failures = this.receivedBytes > before ? 1 : failures + 1;
        const delay = WHOLE_FILE_DELAYS_MS[failures - 1];
        if (delay !== undefined && mayTryAgain()) await new Promise<void>((resolve) => this.later(delay, resolve));
      }
      if (dropped()) return;
    }
    if (this.whole) {
      this.fold();
      this.keep(new Blob(this.folded, { type: "video/mp4" }));
    }
    if (!this.whole) this.reason = { kind: this.receivedBytes > 0 ? "cutOff" : "unreadable", detail: miss };
    this.forgetBytes();
    this.cutOff = !this.whole;
    if (!this.whole) this.readDirectly();
    else if (this.wantsSource) this.useSource(this.objectUrl!);
    onSettled();
  }

  private async fetchRest(meter: DownloadMeter, mayGoOn: () => boolean): Promise<void> {
    const attempt = (this.attempt = new AbortController());
    const stop = () => attempt.abort();
    this.lifetime.signal.addEventListener("abort", stop, { once: true });
    let silence = window.setTimeout(stop, SILENT_DOWNLOAD_MS);
    try {
      const resumes = this.receivedBytes > 0;
      const response = await fetch(this.url, { signal: attempt.signal, ...(resumes && { headers: { Range: `bytes=${this.receivedBytes}-` } }) });
      attempt.signal.throwIfAborted();
      if (!response.ok || !response.body) throw new Unanswered(response.status);
      if (response.status !== 206) this.forgetBytes();
      const length = Number(response.headers.get("Content-Length"));
      this.totalBytes = length > 0 ? this.receivedBytes + length : null;
      if (this.totalBytes !== null && !mayGoOn()) return;
      const reader = response.body.getReader();
      for (let read = await reader.read(); !read.done; read = await reader.read()) {
        attempt.signal.throwIfAborted();
        window.clearTimeout(silence);
        silence = window.setTimeout(stop, SILENT_DOWNLOAD_MS);
        this.take(read.value);
        meter.note(read.value.length);
        if (this.totalBytes === null && !mayGoOn()) return;
      }
      attempt.signal.throwIfAborted();
      if (this.totalBytes !== null && this.receivedBytes < this.totalBytes) throw new Error("incomplete");
    } finally {
      window.clearTimeout(silence);
      this.lifetime.signal.removeEventListener("abort", stop);
    }
  }

  private later(delay: number, act: () => void): void {
    const { round } = this;
    this.timer = window.setTimeout(() => {
      if (round !== this.round) return;
      if (!document.hidden) return act();
      document.addEventListener("visibilitychange", () => round === this.round && this.later(delay, act), { once: true, signal: this.lifetime.signal });
    }, delay);
  }

  private load(address: string, substitute: ReadFailure | null): void {
    this.waiting = false;
    this.started = true;
    this.video.src = address;
    this.host.onReloaded(substitute);
  }

  private async fallBack(): Promise<void> {
    const { round } = this;
    const { signal } = this.lifetime;
    const dropped = () => signal.aborted || round !== this.round;
    if (dropped()) return;
    try {
      const response = await fetch(this.url, { signal });
      if (dropped()) return;
      if (!response.ok) return this.giveUp(mayPass(response.status));
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (dropped()) return;
      this.failure = { ...this.failure, tag: relabelInBandH264(bytes) };
      this.keep(new Blob([bytes], { type: "video/mp4" }));
      this.fellBack = true;
      this.load(this.objectUrl!, this.failure);
    } catch {
      if (!dropped()) this.giveUp(true);
    }
  }

  private giveUp(lostConnection: boolean): void {
    this.waiting = false;
    this.fellBack = true;
    this.host.onGaveUp(this.failure, lostConnection);
  }
}
