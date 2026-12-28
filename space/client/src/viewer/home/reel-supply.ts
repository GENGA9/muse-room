// @ts-nocheck
import type { ClipPart } from "./clip-scene";
import { joinClips, type PartSpan } from "./clip-join";
import { type DownloadMeter, type FileOrigin, originOf, SILENT_DOWNLOAD_MS, type Supply } from "./clip-supply";

const RETRY_DELAYS_MS = [500, 2000, 5000];
const OPEN_LIMIT_MS = 3000;
const NUDGE_AFTER_MS = 1000;
const SEAMS_LIMIT_MS = 1500;
const LENGTH_SLACK_SECONDS = 0.2;
const FOLD_BYTES = 1_000_000;

export type ReelLoss = "unreadable" | "cutOff" | "unjoinable" | "unplayable";

export interface ReelPiece {
  part: ClipPart;
  file: string;
  url: string;
}

export interface ReelHost {
  signal: AbortSignal;
  meter: DownloadMeter;
  onSized(): void;
  onReady(): void;
  onLost(loss: ReelLoss): void;
}

class Lost extends Error {
  constructor(readonly loss: ReelLoss) {
    super(loss);
  }
}

class PieceFetch {
  received = 0;
  total: number | null = null;
  private folded: Blob[] = [];
  private loose: Uint8Array<ArrayBuffer>[] = [];
  private looseBytes = 0;

  constructor(
    private readonly url: string,
    private readonly meter: DownloadMeter,
    private readonly onSized: () => void,
  ) {}

  async read(signal: AbortSignal): Promise<Blob> {
    let failures = 0;
    for (;;) {
      const before = this.received;
      try {
        await this.readRest(signal);
        this.fold();
        return new Blob(this.folded, { type: "video/mp4" });
      } catch {
        signal.throwIfAborted();
        failures = this.received > before ? 1 : failures + 1;
        const delay = RETRY_DELAYS_MS[failures - 1];
        if (delay === undefined || (this.received === 0 && failures > 1)) throw new Lost(this.received === 0 ? "unreadable" : "cutOff");
        await new Promise((resolve) => window.setTimeout(resolve, delay));
        signal.throwIfAborted();
      }
    }
  }

  private async readRest(signal: AbortSignal): Promise<void> {
    const attempt = new AbortController();
    const stop = () => attempt.abort();
    signal.addEventListener("abort", stop, { once: true });
    let silence = window.setTimeout(stop, SILENT_DOWNLOAD_MS);
    try {
      const response = await fetch(this.url, { signal: attempt.signal, ...(this.received > 0 && { headers: { Range: `bytes=${this.received}-` } }) });
      if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
      if (response.status !== 206) this.forget();
      const length = Number(response.headers.get("Content-Length"));
      this.total = length > 0 ? this.received + length : null;
      if (this.total !== null) this.onSized();
      const reader = response.body.getReader();
      for (let read = await reader.read(); !read.done; read = await reader.read()) {
        attempt.signal.throwIfAborted();
        window.clearTimeout(silence);
        silence = window.setTimeout(stop, SILENT_DOWNLOAD_MS);
        this.take(read.value);
      }
      attempt.signal.throwIfAborted();
      if (this.total !== null && this.received < this.total) throw new Error("incomplete");
      this.total = this.received;
    } finally {
      window.clearTimeout(silence);
      signal.removeEventListener("abort", stop);
    }
  }

  private take(chunk: Uint8Array<ArrayBuffer>): void {
    this.loose.push(chunk);
    this.looseBytes += chunk.length;
    this.received += chunk.length;
    this.meter.note(chunk.length);
    if (this.looseBytes >= FOLD_BYTES) this.fold();
  }

  private fold(): void {
    if (this.loose.length > 0) this.folded.push(new Blob(this.loose));
    this.loose = [];
    this.looseBytes = 0;
  }

  private forget(): void {
    this.folded = [];
    this.loose = [];
    this.looseBytes = 0;
    this.received = 0;
  }
}

export class ReelSupply implements Supply {
  readonly fetchesWhole = true;
  readonly readsDirectly = false;
  readonly isCutOff = false;
  readonly isRetrying = false;
  readonly detour = null;
  private started = false;
  private ready = false;
  private objectUrl: string | null = null;
  private keptBytes = 0;
  private knownBytes: number | null = null;
  private fetches: PieceFetch[] = [];
  private files: Blob[] = [];
  private partSpans: PartSpan[] = [];
  private run = new AbortController();
  private sourceReady!: Promise<void>;
  private announceSource = () => {};

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly pieces: readonly ReelPiece[],
    private readonly host: ReelHost,
  ) {
    this.awaitSource();
    host.signal.addEventListener("abort", () => this.dispose(), { once: true });
  }

  get origin(): FileOrigin | undefined {
    return originOf(this.pieces[0].url);
  }

  get begun(): boolean {
    return this.started;
  }

  get arrived(): boolean {
    return this.ready;
  }

  get canUnlock(): boolean {
    return this.ready;
  }

  get playsHeld(): boolean {
    return this.objectUrl !== null && this.video.src === this.objectUrl;
  }

  get size(): number | null {
    return this.totalBytes ?? this.knownBytes;
  }

  get bytesLeft(): number | null {
    if (this.objectUrl) return 0;
    return this.totalBytes === null ? null : this.totalBytes - this.receivedBytes;
  }

  get heldBytes(): number {
    return this.objectUrl ? this.keptBytes : this.receivedBytes;
  }

  get reservedBytes(): number {
    if (this.objectUrl) return this.keptBytes;
    return this.started ? (this.totalBytes ?? this.receivedBytes) : 0;
  }

  spanOf(part: ClipPart): PartSpan | null {
    return this.partSpans[this.pieces.findIndex((piece) => piece.part === part)] ?? null;
  }

  fileOf(part: ClipPart): Blob | null {
    return this.files[this.pieces.findIndex((piece) => piece.part === part)] ?? null;
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    const { signal } = (this.run = new AbortController());
    void this.prepare(signal).then(
      () => this.host.onReady(),
      (error) => {
        if (signal.aborted) return;
        this.run.abort();
        this.host.onLost(error instanceof Lost ? error.loss : "unjoinable");
      },
    );
  }

  adopt(): void {}

  connect(): Promise<void> {
    this.start();
    if (this.objectUrl && !this.video.src) this.useSource(this.objectUrl);
    return this.sourceReady;
  }

  disconnect(): boolean {
    if (!this.video.src || !this.ready) return false;
    this.emptyVideo();
    return true;
  }

  reconnect(): void {
    if (this.objectUrl && this.video.src) this.video.src = this.objectUrl;
  }

  failed(): void {
    if (!this.started || !this.objectUrl) return;
    this.run.abort();
    this.host.onLost("unplayable");
  }

  release(): void {
    this.run.abort();
    this.knownBytes = this.size;
    this.fetches = [];
    this.files = [];
    this.partSpans = [];
    this.started = false;
    this.ready = false;
    this.keep(null);
    this.announceSource();
    this.awaitSource();
    this.emptyVideo();
  }

  dispose(): void {
    this.run.abort();
    this.fetches = [];
    this.files = [];
    this.keep(null);
  }

  private get receivedBytes(): number {
    return this.fetches.reduce((sum, { received }) => sum + received, 0);
  }

  private get totalBytes(): number | null {
    if (this.fetches.length === 0 || this.fetches.some(({ total }) => total === null)) return null;
    return this.fetches.reduce((sum, { total }) => sum + total!, 0);
  }

  private async prepare(signal: AbortSignal): Promise<void> {
    const sized = () => {
      if (!signal.aborted && this.totalBytes !== null) this.host.onSized();
    };
    this.fetches = this.pieces.map(({ url }) => new PieceFetch(url, this.host.meter, sized));
    const files = await Promise.all(this.fetches.map((piece) => piece.read(signal)));
    signal.throwIfAborted();
    const joined = await joinClips(files);
    signal.throwIfAborted();
    if (!joined) throw new Lost("unjoinable");
    this.files = files;
    this.partSpans = joined.spans;
    this.keep(joined.file);
    this.useSource(this.objectUrl!);
    if (!(await this.opens(signal))) throw new Lost("unplayable");
    signal.throwIfAborted();
    if (!(await this.crossesSeams(signal))) throw new Lost("unplayable");
    signal.throwIfAborted();
    this.ready = true;
  }

  private async opens(signal: AbortSignal): Promise<boolean> {
    const { video } = this;
    const length = this.partSpans.at(-1)!.to;
    const known = () => video.readyState >= HTMLMediaElement.HAVE_METADATA;
    if (!known()) {
      await new Promise<void>((resolve) => {
        const settle = () => {
          window.clearTimeout(nudge);
          window.clearTimeout(limit);
          video.removeEventListener("loadedmetadata", settle);
          signal.removeEventListener("abort", settle);
          resolve();
        };
        const nudge = window.setTimeout(() => {
          video.play().catch(() => {});
          video.pause();
        }, NUDGE_AFTER_MS);
        const limit = window.setTimeout(settle, OPEN_LIMIT_MS);
        video.addEventListener("loadedmetadata", settle);
        signal.addEventListener("abort", settle, { once: true });
      });
    }
    return known() && Math.abs(video.duration - length) <= LENGTH_SLACK_SECONDS;
  }

  private crossesSeams(signal: AbortSignal): Promise<boolean> {
    const { video } = this;
    const seams = [...this.partSpans.slice(1).map(({ from }) => from), 0];
    return new Promise((resolve) => {
      const settle = (sound: boolean) => {
        window.clearTimeout(limit);
        video.removeEventListener("seeked", next);
        video.removeEventListener("error", spoil);
        signal.removeEventListener("abort", spoil);
        if (sound && seams.length > 0) video.currentTime = 0;
        resolve(sound);
      };
      const spoil = () => settle(false);
      const next = () => {
        const seam = seams.shift();
        if (seam === undefined) settle(true);
        else video.currentTime = seam;
      };
      const limit = window.setTimeout(() => settle(video.error === null), SEAMS_LIMIT_MS);
      video.addEventListener("seeked", next);
      video.addEventListener("error", spoil);
      signal.addEventListener("abort", spoil, { once: true });
      next();
    });
  }

  private useSource(address: string): void {
    this.video.src = address;
    this.announceSource();
  }

  private awaitSource(): void {
    this.sourceReady = new Promise((resolve) => (this.announceSource = resolve));
  }

  private emptyVideo(): void {
    this.video.pause();
    if (!this.video.src) return;
    this.video.removeAttribute("src");
    this.video.load();
  }

  private keep(file: Blob | null): void {
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.objectUrl = file && URL.createObjectURL(file);
    this.keptBytes = file?.size ?? 0;
  }
}
