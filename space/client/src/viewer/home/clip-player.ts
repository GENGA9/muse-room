// @ts-nocheck
import { createElement } from "../desktop/dom";
import { REST_CLIP, TALK_CLIP } from "./clip-choice";
import type { ClipManifest } from "./clip-manifest";
import { ClipRotation } from "./clip-rotation";
import type { ClipPart, ClipStep } from "./clip-scene";
import { ClipSupply, type ReadFailure } from "./clip-supply";
import type { PoseBridge } from "./pose-bridge";
import { findWayHome, forgetWay, type WayHome } from "./way-finder";

const FADE_MS = 140;
const LOADED_CHECK_MS = 200;
const HANDOFF_MS = FADE_MS + 60;
const FIRST_FRAME_LIMIT_MS = 1500;
const ENDING_GRACE_MS = 1500;
const SHORTEST_WAIT_MS = 50;
const REPLAY_DELAY_MS = 250;
const BUFFER_SLACK_SECONDS = 0.1;
const LOAD_TURN_LIMIT_MS = 8000;
const LOAD_SETTLED_EVENTS = ["loadeddata", "suspend", "error"] as const;
const GESTURE_EVENTS = ["pointerdown", "pointerup", "touchend", "click", "keydown"] as const;
const EARLY_CLIPS = [REST_CLIP, "welcome"];

export interface ClipPlayerEvents {
  onShown(step: ClipStep, video: HTMLVideoElement): void;
  onEnded(step: ClipStep): void;
  onLost(clip: string, part: ClipPart, failure: ReadFailure): void;
  onBlocked?(): void;
  onRetrying?(): void;
  onSubstituted?(failure: ReadFailure): void;
}

interface ClipSource {
  clip: string;
  part: ClipPart;
  files: string[];
  rotation: ClipRotation;
}

function settledWithin(signal: AbortSignal, begin: (settle: () => void) => () => void): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const settle = () => {
      window.clearTimeout(timer);
      signal.removeEventListener("abort", settle);
      clean();
      resolve();
    };
    const timer = window.setTimeout(settle, FIRST_FRAME_LIMIT_MS);
    const clean = begin(settle);
    signal.addEventListener("abort", settle, { once: true });
  });
}

function waitMs(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      window.clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = window.setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}

function rewind(video: HTMLVideoElement, signal: AbortSignal): Promise<void> {
  if (video.currentTime === 0) return Promise.resolve();
  return settledWithin(signal, (settle) => {
    video.addEventListener("seeked", settle, { once: true });
    video.currentTime = 0;
    return () => video.removeEventListener("seeked", settle);
  });
}

function canPlayThrough({ readyState, buffered, duration }: HTMLVideoElement): boolean {
  if (readyState >= HTMLMediaElement.HAVE_ENOUGH_DATA) return true;
  if (readyState < HTMLMediaElement.HAVE_FUTURE_DATA || buffered.length === 0) return false;
  return buffered.start(0) <= BUFFER_SLACK_SECONDS && buffered.end(0) >= duration - BUFFER_SLACK_SECONDS;
}

function nextFrame(video: HTMLVideoElement, signal: AbortSignal): Promise<void> {
  return settledWithin(signal, (settle) => {
    const frame = video.requestVideoFrameCallback(settle);
    return () => video.cancelVideoFrameCallback(frame);
  });
}

function listSources({ clips }: ClipManifest): ClipSource[] {
  return [...clips].flatMap(([clip, { file, variants, enter, exit }]) => {
    const source = (part: ClipPart, files: string[]): ClipSource => ({ clip, part, files, rotation: new ClipRotation() });
    return [
      source("main", [...new Set([file, ...variants])]),
      ...(enter ? [source("enter", [enter])] : []),
      ...(exit ? [source("exit", [exit])] : []),
    ];
  });
}

export class ClipPlayer {
  private readonly videos = new Map<string, HTMLVideoElement>();
  private readonly sources: ClipSource[];
  private step: ClipStep | null = null;
  private front: HTMLVideoElement | null = null;
  private wanted: HTMLVideoElement | null = null;
  private depth = 1;
  private turn = 0;
  private readonly lifetime = new AbortController();
  private readonly supplies = new Map<HTMLVideoElement, ClipSupply>();
  private readonly unstarted: HTMLVideoElement[] = [];
  private loading = 0;
  private downloads = Promise.resolve();
  private gesture: AbortController | null = null;
  private retryTimer: number | undefined;
  private endingTimer: number | undefined;
  private endedVideo: HTMLVideoElement | null = null;
  private readonly waysHome = new Map<HTMLVideoElement, WayHome>();
  private readonly unstudied: string[];
  private study: AbortController | null = null;
  private headingHome: HTMLVideoElement | null = null;
  private frontClip = "";

  constructor(
    layer: HTMLElement,
    private readonly manifest: ClipManifest,
    address: string | ((file: string) => string),
    private readonly events: ClipPlayerEvents,
    private readonly bridge: PoseBridge | null = null,
    private readonly findWay: typeof findWayHome = findWayHome,
    private readonly loadsAtOnce = Infinity,
  ) {
    this.sources = listSources(manifest);
    for (const file of new Set(this.sources.flatMap(({ files }) => files))) {
      const video = createElement("video", { muted: true, playsInline: true, preload: "auto", tabIndex: -1 });
      video.dataset.file = file;
      video.style.opacity = "0";
      video.disablePictureInPicture = true;
      video.addEventListener("ended", () => this.finish(video));
      video.addEventListener("error", () => this.trouble(file, String(video.error?.code ?? "")));
      const url = typeof address === "string" ? new URL(file, address).href : address(file);
      this.supplies.set(video, this.supply(video, file, url));
      this.videos.set(file, video);
      layer.append(video);
    }
    this.queueLoads();
    const playedOnce = bridge ? [...manifest.clips.values()].filter(({ loop, lines }) => !loop && !lines) : [];
    this.unstudied = [...new Set(playedOnce.flatMap(({ file, variants }) => [file, ...variants]))];
  }

  async show(step: ClipStep | null): Promise<void> {
    this.step = step;
    const source = step && this.sourceOf(step);
    if (step && source) return this.play(step, source.rotation.next(source.files));
    this.turn++;
    this.wanted = null;
    window.clearTimeout(this.endingTimer);
    this.stayAway();
  }

  isReady(clip: string): boolean {
    const videos = this.videosOf(clip);
    return videos.length > 0 && videos.every(canPlayThrough);
  }

  warm(clip: string): void {
    for (const video of this.videosOf(clip)) {
      if (video === this.front || video === this.wanted) continue;
      this.supplies.get(video)!.start();
      void video.play().then(() => this.restIfUnused(video), () => {});
    }
  }

  resume(): void {
    const video = this.front;
    if (!video || !video.paused || video !== this.wanted || video === this.headingHome) return;
    void video.play().catch((error) => {
      if (this.front === video && this.step) this.recover(this.step, video.dataset.file!, error);
    });
  }

  dispose(): void {
    this.turn++;
    this.lifetime.abort();
    this.gesture?.abort();
    window.clearTimeout(this.retryTimer);
    this.study?.abort();
    this.study = null;
    window.clearTimeout(this.endingTimer);
    for (const video of this.videos.values()) this.discard(video);
    this.videos.clear();
    this.supplies.clear();
    this.unstarted.length = 0;
    this.bridge?.dispose();
    for (const way of this.waysHome.values()) forgetWay(way);
    this.waysHome.clear();
    this.step = null;
    this.front = null;
    this.wanted = null;
    this.headingHome = null;
    this.endedVideo = null;
  }

  private async play(step: ClipStep, file: string): Promise<void> {
    const turn = ++this.turn;
    this.study?.abort();
    window.clearTimeout(this.endingTimer);
    const video = this.videos.get(file)!;
    this.wanted = video;
    this.gesture?.abort();
    this.supplies.get(video)!.start();
    this.finishFades();

    video.loop = !step.once;
    const leaving = this.front;
    const continues = video !== leaving && leaving !== null && leaving === this.endedVideo && this.frontClip === step.clip && this.isScripted(step.clip);
    if (video === leaving) this.stayAway();
    else if (leaving && !continues) this.headHome(leaving);
    const replays = video.ended || video === this.endedVideo;
    this.endedVideo = null;
    const { signal } = this.lifetime;
    if (video !== leaving || replays) await rewind(video, signal);
    if (turn !== this.turn) return;
    const firstFrameReady = video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
    try {
      await video.play();
    } catch (error) {
      if (turn === this.turn) this.recover(step, file, error);
      return;
    }
    if (video !== leaving && !firstFrameReady) await nextFrame(video, signal);
    if (turn !== this.turn) return this.restIfUnused(video);

    if (video !== leaving) this.bringForward(video, leaving, continues);
    this.frontClip = step.clip;
    this.awaitEnding(step, video);
    this.events.onShown(step, video);
    if (step.clip !== TALK_CLIP && !this.isScripted(step.clip)) void this.studyWaysHome();
  }

  private supply(video: HTMLVideoElement, file: string, url: string): ClipSupply {
    return new ClipSupply(video, url, {
      signal: this.lifetime.signal,
      inTurn: (work) => void (this.downloads = this.downloads.then(work)),
      onRetrying: () => this.events.onRetrying?.(),
      onReloaded: (substitute) => {
        if (substitute) this.events.onSubstituted?.(substitute);
        if (this.wanted === video && this.step) void this.play(this.step, file);
      },
      onGaveUp: (failure) => this.fail(file, failure),
    });
  }

  private queueLoads(): void {
    const videos = [...this.videos.values()];
    if (this.loadsAtOnce >= videos.length) {
      for (const video of videos) this.supplies.get(video)!.start();
      return;
    }
    const early = EARLY_CLIPS.flatMap((clip) => this.videosOf(clip));
    this.unstarted.push(...new Set([...early, ...videos]));
    this.loadNext();
  }

  private loadNext(): void {
    while (this.loading < this.loadsAtOnce && this.unstarted.length > 0) {
      const video = this.unstarted.shift()!;
      const supply = this.supplies.get(video);
      if (!supply || video === this.wanted || video === this.front) continue;
      this.loading++;
      const listening = new AbortController();
      const settle = () => {
        window.clearTimeout(timer);
        listening.abort();
        this.loading--;
        this.loadNext();
      };
      const timer = window.setTimeout(settle, LOAD_TURN_LIMIT_MS);
      for (const type of LOAD_SETTLED_EVENTS) video.addEventListener(type, settle, { signal: listening.signal });
      this.lifetime.signal.addEventListener("abort", () => window.clearTimeout(timer), { signal: listening.signal });
      supply.start();
    }
  }

  private async studyWaysHome(): Promise<void> {
    const { signal } = (this.study = new AbortController());
    while (this.unstudied.length > 0 && [...this.videos.values()].some(({ readyState }) => readyState < HTMLMediaElement.HAVE_ENOUGH_DATA)) {
      await waitMs(LOADED_CHECK_MS, signal);
      if (signal.aborted) return;
    }
    const { fps, hitAreas } = this.manifest;
    const face = hitAreas.find(({ id }) => id === "face");
    while (this.unstudied.length > 0) {
      const video = this.videos.get(this.unstudied[0]);
      const way = video ? await this.findWay({ url: video.src, fps, face, signal }) : null;
      if (signal.aborted) {
        if (way) forgetWay(way);
        return;
      }
      this.unstudied.shift();
      if (video && way) this.waysHome.set(video, way);
    }
  }

  private headHome(leaving: HTMLVideoElement): void {
    if (this.headingHome === leaving) return;
    const way = this.waysHome.get(leaving);
    if (!way || !this.bridge?.headHome(way, leaving.currentTime)) return;
    this.headingHome = leaving;
    leaving.pause();
  }

  private stayAway(): void {
    if (this.headingHome === null || this.headingHome !== this.front) return;
    this.headingHome = null;
    this.bridge?.release();
  }

  private awaitEnding(step: ClipStep, video: HTMLVideoElement): void {
    if (!step.once && this.sourceOf(step)!.files.length === 1) return;
    const msLeft = () => (video.duration - video.currentTime) * 1000;
    if (!Number.isFinite(msLeft())) return;
    const deadline = performance.now() + msLeft() + ENDING_GRACE_MS;
    if (step.once && this.isScripted(step.clip)) {
      this.endingTimer = window.setTimeout(() => this.end(step, video), msLeft() + ENDING_GRACE_MS);
      return;
    }
    const wait = () => {
      const untilHandoff = Math.max(SHORTEST_WAIT_MS, msLeft() - HANDOFF_MS);
      this.endingTimer = window.setTimeout(check, step.once ? Math.min(untilHandoff, deadline - performance.now()) : untilHandoff);
    };
    const check = () => {
      const overdue = step.once && performance.now() >= deadline;
      if (msLeft() > HANDOFF_MS && !overdue) wait();
      else if (step.once) this.end(step, video);
      else this.beginNextLap(step, video, msLeft());
    };
    wait();
  }

  private end(step: ClipStep, video: HTMLVideoElement): void {
    this.endedVideo = video;
    this.events.onEnded(step);
  }

  private beginNextLap(step: ClipStep, video: HTMLVideoElement, msLeft: number): void {
    const { rotation, files } = this.sourceOf(step)!;
    const file = rotation.next(files);
    if (this.videos.get(file) !== video) return void this.play(step, file);
    this.endingTimer = window.setTimeout(() => this.awaitEnding(step, video), msLeft + HANDOFF_MS);
  }

  private bringForward(video: HTMLVideoElement, leaving: HTMLVideoElement | null, cut: boolean): void {
    this.front = video;
    this.headingHome = null;
    video.style.zIndex = String(++this.depth);
    video.style.opacity = "";
    const restOthers = () => {
      if (this.front !== video) return;
      for (const other of this.videos.values()) this.restIfUnused(other);
    };
    if (!leaving || cut) {
      this.bridge?.release();
      if (!leaving) return restOthers();
      return void nextFrame(video, this.lifetime.signal).then(restOthers);
    }
    if (this.bridge?.carry(leaving, video, restOthers)) return leaving.pause();
    void video.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS }).finished.then(restOthers, () => {});
  }

  private finishFades(): void {
    for (const video of this.videos.values()) for (const fade of video.getAnimations()) fade.finish();
  }

  private restIfUnused(video: HTMLVideoElement): void {
    if (video === this.front || video === this.wanted) return;
    video.pause();
    if (video.currentTime !== 0) video.currentTime = 0;
  }

  private isScripted(clip: string): boolean {
    return this.manifest.clips.get(clip)?.lines !== undefined;
  }

  private videosOf(clip: string): HTMLVideoElement[] {
    const files = this.sources.filter((source) => source.clip === clip).flatMap(({ files }) => files);
    return files.flatMap((file) => this.videos.get(file) ?? []);
  }

  private finish(video: HTMLVideoElement): void {
    if (this.front !== video || this.wanted !== video || !this.step?.once) return;
    window.clearTimeout(this.endingTimer);
    if (this.endedVideo !== video) this.end(this.step, video);
  }

  private recover(step: ClipStep, file: string, error: unknown): void {
    const { turn } = this;
    const retry = () => {
      if (turn === this.turn) void this.play(step, file);
    };
    const reason = error instanceof DOMException ? error.name : "";
    const options = { once: true, signal: this.lifetime.signal };
    if (reason === "NotAllowedError") this.awaitGesture(step, file);
    else if (reason !== "AbortError") this.trouble(file, String(this.videos.get(file)?.error?.code ?? (reason || "play")));
    else if (document.hidden) document.addEventListener("visibilitychange", retry, options);
    else {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = window.setTimeout(retry, REPLAY_DELAY_MS);
    }
  }

  private awaitGesture(step: ClipStep, file: string): void {
    const video = this.videos.get(file)!;
    const { turn } = this;
    this.gesture?.abort();
    const listening = (this.gesture = new AbortController());
    const retry = () => {
      if (turn !== this.turn) return listening.abort();
      void video.play().then(() => {
        if (turn !== this.turn) return;
        listening.abort();
        void this.play(step, file);
      }, () => {});
    };
    for (const type of GESTURE_EVENTS) window.addEventListener(type, retry, { capture: true, signal: listening.signal });
    this.events.onBlocked?.();
  }

  private trouble(file: string, code: string): void {
    const video = this.videos.get(file);
    if (video) this.supplies.get(video)?.failed(code);
  }

  private fail(file: string, failure: ReadFailure): void {
    const video = this.videos.get(file);
    if (!video) return;
    this.videos.delete(file);
    if (this.front === video) this.front = null;
    const way = this.waysHome.get(video);
    if (this.headingHome === video || way) this.bridge?.release();
    if (this.headingHome === video) this.headingHome = null;
    if (way) {
      forgetWay(way);
      this.waysHome.delete(video);
    }
    const wasWanted = this.wanted === video;
    this.discard(video);
    for (const source of this.sources.filter(({ files }) => files.includes(file))) {
      source.files = source.files.filter((other) => other !== file);
      if (source.files.length === 0) this.events.onLost(source.clip, source.part, failure);
    }
    if (wasWanted && this.wanted === video && this.step && this.sourceOf(this.step)) void this.show(this.step);
  }

  private sourceOf({ clip, part }: ClipStep): ClipSource | undefined {
    return this.sources.find((source) => source.clip === clip && source.part === part && source.files.length > 0);
  }

  private discard(video: HTMLVideoElement): void {
    this.supplies.get(video)?.dispose();
    this.supplies.delete(video);
    for (const fade of video.getAnimations()) fade.cancel();
    video.pause();
    video.remove();
    video.removeAttribute("src");
    video.load();
  }
}
