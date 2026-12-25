// @ts-nocheck
import { createElement } from "../desktop/dom";
import type { HitArea } from "./clip-manifest";
import { measureFlow, SAMPLE_HEIGHT, SAMPLE_WIDTH, sampleAreaOf, type Shade, shadeOf } from "./pose-flow";
import { coarseOf, coversFace, isResting, isTooFar, planWay } from "./way-home";

export const MAX_PICTURE_WIDTH = 1280;
export const MAX_PICTURE_HEIGHT = 720;

const FRAMES_PER_STEP = 2;
const GLANCES = [0.5, 0.7, 0.3];
const READING_RATE = 2.5;
const READING_GRACE_MS = 500;
const EDGE_OF_STEP = 0.01;
const VIDEO_WAIT_LIMIT_MS = 10_000;

export interface WayStop {
  step: number;
  picture: ImageBitmap;
  moves: Float32Array;
}

export interface WayHome {
  home: number;
  homeShade: Shade;
  entries: (number | null)[];
  stops: WayStop[];
  faceClearFrom: number;
  stepSeconds: number;
}

export interface WayStudy {
  url: string;
  fps: number;
  face: HitArea | undefined;
  signal: AbortSignal;
}

export interface PictureSize {
  width: number;
  height: number;
}

export function pictureSize(width: number, height: number): PictureSize | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  const scale = Math.min(1, MAX_PICTURE_WIDTH / width, MAX_PICTURE_HEIGHT / height);
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

const breathe = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));

export function forgetWay({ stops }: WayHome): void {
  for (const { picture } of stops) picture.close();
}

function abortError(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException("aborted", "AbortError");
}

function once(
  video: HTMLVideoElement,
  type: "seeked" | "loadeddata",
  signal: AbortSignal,
  begin: () => void,
): Promise<void> {
  if (signal.aborted) return Promise.reject(abortError(signal));
  if (video.error) return Promise.reject(new Error("video error"));
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      window.clearTimeout(timer);
      video.removeEventListener(type, onDone);
      video.removeEventListener("error", onError);
      signal.removeEventListener("abort", onAbort);
    };
    const onDone = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error("video error"));
    };
    const onAbort = () => {
      cleanup();
      reject(abortError(signal));
    };
    const onTimeout = () => {
      cleanup();
      reject(new Error(`${type} timed out`));
    };
    const timer = window.setTimeout(onTimeout, VIDEO_WAIT_LIMIT_MS);
    video.addEventListener(type, onDone, { once: true });
    video.addEventListener("error", onError, { once: true });
    signal.addEventListener("abort", onAbort, { once: true });
    begin();
  });
}

class FrameReader {
  private readonly video = createElement("video", { muted: true, preload: "auto" });
  private readonly sheet = createElement("canvas", { width: SAMPLE_WIDTH, height: SAMPLE_HEIGHT }).getContext("2d", {
    willReadFrequently: true,
  })!;
  private readonly onAbort = () => this.close();
  private closed = false;

  constructor(
    readonly stepSeconds: number,
    private readonly signal: AbortSignal,
  ) {
    this.sheet.imageSmoothingQuality = "high";
    signal.addEventListener("abort", this.onAbort, { once: true });
  }

  get steps(): number {
    return Math.floor(this.video.duration / this.stepSeconds);
  }

  open(url: string): Promise<void> {
    return once(this.video, "loadeddata", this.signal, () => (this.video.src = url));
  }

  async readAt<Read>(step: number, read: () => Read): Promise<Read> {
    this.signal.throwIfAborted();
    await this.seek(step);
    this.signal.throwIfAborted();
    return read();
  }

  async readAlong<Read>(from: number, to: number, read: () => Read): Promise<Read[]> {
    const reads = new Map<number, Read>();
    reads.set(from, await this.readAt(from, read));
    await this.playUntil(to, (step) => {
      if (step >= from && step <= to && !reads.has(step)) reads.set(step, read());
    });
    this.signal.throwIfAborted();
    for (let step = from; step <= to; step++) if (!reads.has(step)) reads.set(step, await this.readAt(step, read));
    return Array.from({ length: to - from + 1 }, (_, index) => reads.get(from + index)!);
  }

  readonly shade = (): Shade => {
    this.sheet.drawImage(this.video, 0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);
    return shadeOf(this.sheet.getImageData(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT).data, SAMPLE_WIDTH, SAMPLE_HEIGHT);
  };

  readonly picture = (): Promise<ImageBitmap> => {
    const { videoWidth, videoHeight } = this.video;
    const size = pictureSize(videoWidth, videoHeight);
    if (!size) return Promise.reject(new Error("empty video frame"));
    if (size.width < videoWidth || size.height < videoHeight) {
      return createImageBitmap(this.video, {
        resizeWidth: size.width,
        resizeHeight: size.height,
        resizeQuality: "high",
      });
    }
    return createImageBitmap(this.video);
  };

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.signal.removeEventListener("abort", this.onAbort);
    this.video.pause();
    this.video.removeAttribute("src");
    this.video.load();
    this.sheet.canvas.width = 0;
    this.sheet.canvas.height = 0;
  }

  private async playUntil(last: number, onStep: (step: number) => void): Promise<void> {
    this.signal.throwIfAborted();
    const { video } = this;
    if (video.error) throw new Error("video error");
    video.playbackRate = READING_RATE;
    const rawMs = (((last + 1) * this.stepSeconds - video.currentTime) * 1000) / READING_RATE + READING_GRACE_MS;
    const longestMs = Number.isFinite(rawMs) ? Math.max(READING_GRACE_MS, rawMs) : VIDEO_WAIT_LIMIT_MS;
    await new Promise<void>((resolve, reject) => {
      let watching = true;
      let frameHandle: number | null = null;
      const cleanup = () => {
        watching = false;
        window.clearTimeout(timer);
        if (frameHandle !== null) {
          video.cancelVideoFrameCallback?.(frameHandle);
          frameHandle = null;
        }
        video.removeEventListener("ended", finish);
        video.removeEventListener("error", fail);
        this.signal.removeEventListener("abort", finish);
      };
      const finish = () => {
        if (!watching) return;
        cleanup();
        resolve();
      };
      const fail = () => {
        if (!watching) return;
        cleanup();
        reject(new Error("video error"));
      };
      const timer = window.setTimeout(finish, longestMs);
      const watch = () => {
        frameHandle = video.requestVideoFrameCallback((_now, { mediaTime }) => {
          frameHandle = null;
          if (!watching || this.signal.aborted) return;
          const step = Math.floor(mediaTime / this.stepSeconds + EDGE_OF_STEP);
          onStep(step);
          if (step >= last) finish();
          else watch();
        });
      };
      watch();
      video.addEventListener("ended", finish, { once: true });
      video.addEventListener("error", fail, { once: true });
      this.signal.addEventListener("abort", finish, { once: true });
      video.play().catch((error) => {
        if (!watching) return;
        if (this.signal.aborted) return finish();
        cleanup();
        reject(error);
      });
    });
    video.pause();
  }

  private seek(step: number): Promise<void> {
    return once(this.video, "seeked", this.signal, () => {
      this.video.currentTime = (step + 1 / (2 * FRAMES_PER_STEP)) * this.stepSeconds;
    });
  }
}

async function everStraysFrom(home: Shade, reader: FrameReader): Promise<boolean> {
  for (const share of GLANCES) {
    const shade = await reader.readAt(Math.floor(reader.steps * share), reader.shade);
    if (!isResting(shade, home) && isTooFar(shade, home)) return true;
  }
  return false;
}

export async function findWayHome({ url, fps, face, signal }: WayStudy): Promise<WayHome | null> {
  const reader = new FrameReader(FRAMES_PER_STEP / fps, signal);
  const taken: Promise<ImageBitmap>[] = [];
  try {
    await reader.open(url);
    if (!Number.isFinite(reader.steps) || reader.steps < 2) return null;
    const homeShade = await reader.readAt(0, reader.shade);
    if (!(await everStraysFrom(homeShade, reader))) return null;

    const shades = await reader.readAlong(0, reader.steps - 1, reader.shade);
    const unhurriedly = async <Result>(work: () => Result): Promise<Result> => {
      await breathe();
      signal.throwIfAborted();
      return work();
    };
    const plan = await planWay({
      coarse: shades.map(coarseOf),
      resting: shades.map((shade) => isResting(shade, homeShade)),
      isLost: (step) => unhurriedly(() => isTooFar(shades[step], homeShade)),
    });
    if (!plan) return null;

    const { start, home, entries } = plan;
    const keepPicture = () => {
      const picture = reader.picture();
      taken.push(picture);
      return picture;
    };
    const pictures = await Promise.all(await reader.readAlong(start, home, keepPicture));
    const area = face && sampleAreaOf(face);
    const stops: WayStop[] = [];
    let faceClearFrom = area ? start : home;
    for (const [index, picture] of pictures.entries()) {
      const step = start + index;
      const { moves } = await unhurriedly(() => measureFlow(shades[step], homeShade));
      if (area && coversFace(area, moves, shades[step], homeShade)) faceClearFrom = Math.min(step + 1, home);
      stops.push({ step, picture, moves });
    }
    return { home, homeShade, entries, stops, faceClearFrom, stepSeconds: reader.stepSeconds };
  } catch (error) {
    for (const picture of taken) picture.then((bitmap) => bitmap.close(), () => {});
    if (!signal.aborted) console.warn("way home not found", url, error);
    return null;
  } finally {
    reader.close();
  }
}
