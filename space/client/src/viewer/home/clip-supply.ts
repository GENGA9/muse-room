// @ts-nocheck
import { byteText } from "./byte-text";

export const RELOAD_DELAYS_MS = [500, 2000];

const SAMPLE_ENTRY_OFFSET = 16;

export interface ReadFailure {
  code: string;
  tag: string | null;
}

export interface SupplyHost {
  signal: AbortSignal;
  inTurn(work: () => Promise<void>): void;
  onRetrying(): void;
  onReloaded(substitute: ReadFailure | null): void;
  onGaveUp(failure: ReadFailure): void;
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

function isBundledAsset(url: string): boolean {
  if (typeof location === "undefined") return false;
  const { protocol, origin } = new URL(url, location.href);
  return (protocol === "http:" || protocol === "https:") && origin === new URL(location.href).origin;
}

export class ClipSupply {
  private started = false;
  private waiting = false;
  private reloads = 0;
  private fellBack = false;
  private failure: ReadFailure = { code: "", tag: null };
  private objectUrl: string | null = null;
  private timer: number | undefined;
  private readonly lifetime = new AbortController();

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly url: string,
    private readonly host: SupplyHost,
  ) {
    host.signal.addEventListener("abort", () => this.dispose(), { once: true });
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.video.src = this.url;
  }

  failed(code: string): void {
    if (this.waiting || this.lifetime.signal.aborted) return;
    if (this.fellBack) return this.host.onGaveUp(this.failure);
    this.waiting = true;
    this.failure = { code, tag: null };
    this.host.onRetrying();
    const delay = RELOAD_DELAYS_MS[this.reloads];
    if (delay !== undefined) {
      this.reloads++;
      this.later(delay, () => this.load(this.url, null));
    } else if (isBundledAsset(this.url)) {
      this.host.inTurn(() => this.fallBack());
    } else {
      this.giveUp();
    }
  }

  dispose(): void {
    this.lifetime.abort();
    window.clearTimeout(this.timer);
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.objectUrl = null;
  }

  private later(delay: number, act: () => void): void {
    this.timer = window.setTimeout(() => {
      if (!document.hidden) return act();
      document.addEventListener("visibilitychange", () => this.later(delay, act), { once: true, signal: this.lifetime.signal });
    }, delay);
  }

  private load(address: string, substitute: ReadFailure | null): void {
    this.waiting = false;
    this.started = true;
    this.video.src = address;
    this.host.onReloaded(substitute);
  }

  private async fallBack(): Promise<void> {
    const { signal } = this.lifetime;
    if (signal.aborted) return;
    try {
      const response = await fetch(this.url, { signal });
      if (!response.ok) return this.giveUp();
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (signal.aborted) return;
      this.failure = { ...this.failure, tag: relabelInBandH264(bytes) };
      this.objectUrl = URL.createObjectURL(new Blob([bytes], { type: "video/mp4" }));
      this.fellBack = true;
      this.load(this.objectUrl, this.failure);
    } catch {
      if (!signal.aborted) this.giveUp();
    }
  }

  private giveUp(): void {
    this.waiting = false;
    this.fellBack = true;
    this.host.onGaveUp(this.failure);
  }
}
