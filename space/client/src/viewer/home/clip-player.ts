// @ts-nocheck
import { createElement } from "../desktop/dom";
import { REST_CLIP, TALK_CLIP } from "./clip-choice";
import type { ClipManifest } from "./clip-manifest";
import { ClipRotation } from "./clip-rotation";
import type { ClipPart, ClipStep } from "./clip-scene";
import { AHEAD_LIMIT_BYTES, chooseReleases, SHELF_LIMIT_BYTES } from "./clip-shelf";
import { ClipSupply, DownloadMeter, SILENT_DOWNLOAD_MS, type ReadFailure } from "./clip-supply";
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
const GUESSED_BYTES = 3_000_000;
const AHEAD_CLIPS = ["smile", "wink"];
const PART_ORDER: readonly ClipPart[] = ["enter", "main", "exit"];
const PULSE_CHECK_MS = 200;
const QUIET_LIMIT_MS = 1000;
const QUIET_LIMIT_WHILE_SPEAKING_MS = 400;
const SEEK_AFTER_MS = 3000;
const RECONNECT_AFTER_MS = 6000;
const PICTURE_LAG_SECONDS = 0.25;
const VOICE_LEAD_SECONDS = 0.2;
const CATCH_UP_EVERY_MS = 1000;
const UNSEEN_PICTURE_LIMIT_MS = 600;
const UNSEEN_PICTURE_CHECK_MS = 50;

export interface ClipPlayerEvents {
  onShown(step: ClipStep, video: HTMLVideoElement): void;
  onEnded(step: ClipStep): void;
  onLost(clip: string, part: ClipPart, failure: ReadFailure): void;
  onBlocked?(): void;
  onRetrying?(): void;
  onSubstituted?(failure: ReadFailure): void;
  onMoving?(moving: boolean): void;
  onArrived?(): void;
  voiceTime?(video: HTMLVideoElement): number | null;
  isExpected?(clip: string): boolean;
}

export interface ClipVitals {
  file: string | null;
  paused: boolean;
  readyState: number;
  quietMs: number | null;
  refusal: string | null;
  files: number;
  bytes: number;
}

interface Pulse {
  aliveAt: number;
  drawnAt: number | null;
  pictureTime: number | null;
  revivals: number;
  still: boolean;
  seenTime: number;
  runningAt: number;
  soughtAt: number;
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

function canPlayThrough(video: HTMLVideoElement): boolean {
  const { readyState } = video;
  if (readyState >= HTMLMediaElement.HAVE_ENOUGH_DATA) return true;
  return readyState >= HTMLMediaElement.HAVE_FUTURE_DATA && hasWholeBuffer(video);
}

function nextFrame(video: HTMLVideoElement, signal: AbortSignal): Promise<void> {
  return settledWithin(signal, (settle) => {
    if (!tellsPictures(video)) return () => {};
    const frame = video.requestVideoFrameCallback(settle);
    return () => video.cancelVideoFrameCallback(frame);
  });
}

function tellsPictures(video: HTMLVideoElement): boolean {
  return typeof video.requestVideoFrameCallback === "function";
}

function firstPicture(video: HTMLVideoElement, limitMs: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const startedAt = performance.now();
    const settle = (told: boolean) => {
      window.clearInterval(timer);
      if (frame !== null) video.cancelVideoFrameCallback(frame);
      signal.removeEventListener("abort", stop);
      resolve(told);
    };
    const stop = () => settle(false);
    const timer = window.setInterval(() => {
      const runs = !video.paused && video.currentTime > 0 && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
      if (runs && performance.now() - startedAt >= limitMs) settle(false);
    }, UNSEEN_PICTURE_CHECK_MS);
    const frame = tellsPictures(video) ? video.requestVideoFrameCallback(() => settle(true)) : null;
    signal.addEventListener("abort", stop, { once: true });
  });
}

function hasWholeBuffer({ buffered, duration }: HTMLVideoElement): boolean {
  if (buffered.length === 0) return false;
  return buffered.start(0) <= BUFFER_SLACK_SECONDS && buffered.end(0) >= duration - BUFFER_SLACK_SECONDS;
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
  private playAttempt = new AbortController();
  private readonly supplies = new Map<HTMLVideoElement, ClipSupply>();
  private readonly unstarted: HTMLVideoElement[] = [];
  private loading = 0;
  private hurried: string | null = null;
  private readonly expected = new Set<string>();
  private readonly asked = new Map<string, boolean>();
  private readonly leavers = new Set<HTMLVideoElement>();
  private readonly usedAt = new Map<HTMLVideoElement, number>();
  private uses = 0;
  private refusal: string | null = null;
  private readonly loadingWhole = new Set<HTMLVideoElement>();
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
  private startup: { video: HTMLVideoElement; progressedAt: number } | null = null;
  private readonly pulses = new Map<HTMLVideoElement, Pulse>();
  private readonly meter = new DownloadMeter();
  private pulseTimer: number | undefined;
  private moving = true;
  private tellsUnseenPictures = true;

  constructor(
    layer: HTMLElement,
    private readonly manifest: ClipManifest,
    address: string | ((file: string) => string),
    private readonly events: ClipPlayerEvents,
    private readonly bridge: PoseBridge | null = null,
    private readonly findWay: typeof findWayHome = findWayHome,
    private readonly loadsAtOnce = Infinity,
    private readonly keepsWholeFiles = false,
  ) {
    this.sources = listSources(manifest);
    for (const file of new Set(this.sources.flatMap(({ files }) => files))) {
      const video = createElement("video", { muted: true, playsInline: true, preload: "auto", tabIndex: -1 });
      video.dataset.file = file;
      video.style.opacity = "0";
      video.disablePictureInPicture = true;
      video.addEventListener("ended", () => this.finish(video));
      video.addEventListener("error", () => this.trouble(file, String(video.error?.code ?? "")));
      video.addEventListener("progress", () => {
        if (this.startup?.video === video) this.startup.progressedAt = performance.now();
      });
      const url = typeof address === "string" ? new URL(file, address).href : address(file);
      this.supplies.set(video, this.supply(video, file, url));
      this.videos.set(file, video);
      layer.append(video);
      this.followPictures(video);
    }
    for (const [clip, { lines }] of manifest.clips) if (lines && (events.isExpected?.(clip) ?? true)) this.expected.add(clip);
    document.addEventListener("visibilitychange", () => { this.startup = null; }, { signal: this.lifetime.signal });
    this.queueLoads();
    this.watchPulse();
    const playedOnce = bridge && !keepsWholeFiles ? [...manifest.clips.values()].filter(({ loop, lines }) => !loop && !lines) : [];
    this.unstudied = [...new Set(playedOnce.flatMap(({ file, variants }) => [file, ...variants]))];
  }

  async show(step: ClipStep | null): Promise<void> {
    this.step = step;
    const source = step && this.sourceOf(step);
    if (step && source) return this.play(step, source.rotation.next(this.choicesOf(source)));
    this.turn++;
    this.playAttempt.abort();
    this.wanted = null;
    this.startup = null;
    window.clearTimeout(this.endingTimer);
    this.stayAway();
  }

  isReady(clip: string): boolean {
    if (this.keepsWholeFiles) {
      const sources = this.sources.filter((source) => source.clip === clip);
      return sources.length > 0 && sources.every(({ files }) => files.some((file) => this.hasWhole(file)));
    }
    const videos = this.videosOf(clip);
    return videos.length > 0 && videos.every(canPlayThrough);
  }

  msUntilReady(clip: string): number | null {
    if (!this.keepsWholeFiles) return null;
    let bytes = 0;
    for (const video of this.videosOf(clip)) {
      const left = this.supplies.get(video)!.bytesLeft;
      if (left === null) return null;
      bytes += left;
    }
    return bytes === 0 ? 0 : this.meter.msFor(bytes);
  }

  pictureTime(video: HTMLVideoElement): number {
    const shown = this.keepsWholeFiles ? this.pulses.get(video)?.pictureTime : null;
    const { currentTime } = video;
    return shown != null && currentTime - shown > PICTURE_LAG_SECONDS ? shown : currentTime;
  }

  get vitals(): ClipVitals {
    const { front } = this;
    const pulse = front && this.pulses.get(front);
    const since = pulse ? (pulse.drawnAt ?? (Number.isFinite(pulse.runningAt) ? pulse.runningAt : null)) : null;
    const held = [...this.supplies.values()];
    return {
      file: front?.dataset.file ?? null,
      paused: front?.paused ?? true,
      readyState: front?.readyState ?? 0,
      quietMs: since === null ? null : performance.now() - since,
      refusal: this.refusal,
      files: held.filter(({ arrived }) => arrived).length,
      bytes: held.reduce((sum, { heldBytes }) => sum + heldBytes, 0),
    };
  }

  ask(clip: string, urgent: boolean): void {
    if (!this.keepsWholeFiles || this.hasEveryPart(clip) || this.videosOf(clip).length === 0) return;
    const hurry = urgent || this.asked.get(clip) === true;
    this.asked.delete(clip);
    this.asked.set(clip, hurry);
    if (hurry) this.clearTheLine();
    this.loadNext();
  }

  forgo(clip: string): void {
    if (!this.keepsWholeFiles) return;
    this.expected.delete(clip);
    if (this.hurried === clip) this.hurried = null;
    this.tidy();
  }

  warm(clip: string): void {
    if (this.keepsWholeFiles) {
      this.expected.add(clip);
      this.hurried = clip;
      return this.loadNext();
    }
    for (const video of this.videosOf(clip)) {
      if (video === this.front || video === this.wanted) continue;
      this.supplies.get(video)!.start();
      void video.play().then(() => this.restIfUnused(video), () => {});
    }
  }

  resume(): void {
    for (const pulse of this.pulses.values()) pulse.aliveAt = performance.now();
    const video = this.front;
    if (!video || !video.paused || video !== this.wanted || video === this.headingHome) return;
    void video.play().catch((error) => {
      this.noteRefusal(error);
      if (this.front === video && this.step) this.recover(this.step, video.dataset.file!, error);
    });
  }

  dispose(): void {
    this.turn++;
    this.lifetime.abort();
    this.playAttempt.abort();
    this.gesture?.abort();
    window.clearTimeout(this.retryTimer);
    window.clearTimeout(this.pulseTimer);
    this.pulses.clear();
    this.study?.abort();
    this.study = null;
    window.clearTimeout(this.endingTimer);
    for (const video of this.videos.values()) this.discard(video);
    this.videos.clear();
    this.supplies.clear();
    this.unstarted.length = 0;
    this.loadingWhole.clear();
    this.expected.clear();
    this.asked.clear();
    this.leavers.clear();
    this.usedAt.clear();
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
    this.playAttempt.abort();
    const attempt = (this.playAttempt = new AbortController());
    this.study?.abort();
    window.clearTimeout(this.endingTimer);
    const video = this.videos.get(file)!;
    if (video !== this.wanted) this.startup = null;
    this.wanted = video;
    this.gesture?.abort();
    this.finishFades();

    video.loop = !step.once;
    const leaving = this.front;
    const continues = video !== leaving && leaving !== null && leaving === this.endedVideo && this.frontClip === step.clip && this.isScripted(step.clip);
    if (video === leaving) this.stayAway();
    else if (leaving && !continues) this.headHome(leaving);
    const leavesOwnLines = leaving !== null && leaving !== this.endedVideo && this.isScripted(this.frontClip);
    const replays = video.ended || video === this.endedVideo;
    this.endedVideo = null;
    const { signal } = attempt;
    const supply = this.supplies.get(video)!;
    if (this.keepsWholeFiles) {
      this.begin(video);
      await supply.connect();
    } else supply.start();
    if (turn !== this.turn) return;
    if (video !== leaving || replays) await rewind(video, signal);
    if (turn !== this.turn) return;
    const firstFrameReady = video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
    this.pulseOf(video).aliveAt = performance.now();
    const pictured = this.keepsWholeFiles && video !== leaving ? firstPicture(video, this.tellsUnseenPictures ? UNSEEN_PICTURE_LIMIT_MS : 0, signal) : null;
    try {
      await video.play();
    } catch (error) {
      attempt.abort();
      if (turn !== this.turn) return;
      this.noteRefusal(error);
      this.recover(step, file, error);
      return;
    }
    const told = pictured ? await pictured : null;
    if (!pictured && video !== leaving && !firstFrameReady) await nextFrame(video, signal);
    if (turn !== this.turn) return this.restIfUnused(video);
    if (told !== null) this.tellsUnseenPictures = told;

    if (video !== leaving) this.bringForward(video, leaving, continues, leavesOwnLines);
    this.frontClip = step.clip;
    this.expected.delete(step.clip);
    this.awaitEnding(step, video);
    this.moving = true;
    this.events.onShown(step, video);
    if (step.clip !== TALK_CLIP && !this.isScripted(step.clip)) void this.studyWaysHome();
  }

  private supply(video: HTMLVideoElement, file: string, url: string): ClipSupply {
    return new ClipSupply(video, url, {
      signal: this.lifetime.signal,
      inTurn: (work) => void (this.downloads = this.downloads.then(work)),
      onRetrying: () => this.events.onRetrying?.(),
      onReloaded: (substitute) => {
        if (this.startup?.video === video) this.startup = null;
        if (substitute) this.events.onSubstituted?.(substitute);
        if (this.wanted === video && this.step) void this.play(this.step, file);
      },
      onGaveUp: (failure) => this.fail(file, failure),
    }, this.keepsWholeFiles ? { meter: this.meter, onSettled: () => this.wholeFileSettled(video), onSized: () => this.wholeFileSized(video) } : null);
  }

  private hasWhole(file: string): boolean {
    const video = this.videos.get(file);
    const supply = video && this.supplies.get(video);
    if (!supply) return false;
    return supply.arrived || (supply.readsDirectly && hasWholeBuffer(video));
  }

  private choicesOf({ files }: ClipSource): string[] {
    if (!this.keepsWholeFiles) return files;
    const whole = files.filter((file) => this.hasWhole(file));
    return whole.length > 0 ? whole : files;
  }

  private hasEveryPart(clip: string): boolean {
    const sources = this.sources.filter((source) => source.clip === clip && source.files.length > 0);
    return sources.length > 0 && sources.every(({ files }) => files.some((file) => this.supplyOf(file)?.arrived || this.supplyOf(file)?.readsDirectly));
  }

  private supplyOf(file: string): ClipSupply | undefined {
    const video = this.videos.get(file);
    return video && this.supplies.get(video);
  }

  private neededPartsOf(clip: string): HTMLVideoElement[] {
    const files = this.partsOf(clip).flatMap(({ files }) => files.find((file) => this.supplyOf(file)?.begun) ?? files[0] ?? []);
    return this.videosFrom(files);
  }

  private partsOf(clip: string): ClipSource[] {
    return PART_ORDER.flatMap((part) => this.sources.filter((source) => source.clip === clip && source.part === part));
  }

  private videosFrom(files: Iterable<string>): HTMLVideoElement[] {
    return [...new Set(files)].flatMap((file) => this.videos.get(file) ?? []);
  }

  private wholeFileSettled(video: HTMLVideoElement): void {
    this.pulseOf(video).aliveAt = performance.now();
    if (this.loadingWhole.delete(video)) this.loading--;
    this.markUsed(video);
    if (this.supplies.get(video)?.readsDirectly && this.isExpectedVideo(video)) void this.fillDirectly(video);
    for (const clip of [...this.asked.keys()]) if (this.hasEveryPart(clip)) this.asked.delete(clip);
    this.events.onArrived?.();
    this.loadNext();
  }

  private async fillDirectly(video: HTMLVideoElement): Promise<void> {
    if (video === this.front || video === this.wanted) return;
    await video.play().catch(() => {});
    this.restIfUnused(video);
  }

  private wholeFileSized(video: HTMLVideoElement): void {
    const bytes = this.supplies.get(video)?.reservedBytes ?? 0;
    if (this.makeRoom(video, bytes)) return;
    if (video === this.front || video === this.wanted) {
      for (const [other, { begun }] of this.supplies) if (begun && !this.isKept(other)) this.putDown(other);
      return;
    }
    this.putDown(video);
    this.loadNext();
  }

  private makeRoom(video: HTMLVideoElement, bytes: number): boolean {
    const needed = this.isNeeded(video);
    const items = [...this.supplies].flatMap(([key, supply]) =>
      key === video
        ? []
        : { key, bytes: supply.reservedBytes, kept: !needed || this.isKept(key), basic: this.isBasicVariant(key), usedAt: this.usedAt.get(key) ?? 0 },
    );
    const releases = chooseReleases(items, (needed ? SHELF_LIMIT_BYTES : AHEAD_LIMIT_BYTES) - bytes);
    releases?.forEach((other) => this.putDown(other));
    return releases !== null;
  }

  private putDown(video: HTMLVideoElement): void {
    this.supplies.get(video)?.release();
    if (this.loadingWhole.delete(video)) this.loading--;
    this.pulses.delete(video);
    this.usedAt.delete(video);
    video.style.opacity = "0";
  }

  private tidy(): void {
    if (!this.keepsWholeFiles) return;
    for (const [clip, { lines }] of this.manifest.clips) {
      if (!lines || this.expected.has(clip)) continue;
      for (const video of this.videosOf(clip)) if (this.supplies.get(video)?.begun && !this.isKept(video)) this.putDown(video);
    }
    this.loadNext();
  }

  private clearTheLine(): void {
    const urgent = new Set([...this.asked].filter(([, hurry]) => hurry).flatMap(([clip]) => this.videosOf(clip)));
    for (const video of [...this.loadingWhole]) {
      const waitsItsTurn = !this.isOnStage(video) && !this.basics.includes(video) && !this.isExpectedVideo(video) && !urgent.has(video);
      if (waitsItsTurn) this.putDown(video);
    }
  }

  private markUsed(video: HTMLVideoElement): void {
    this.usedAt.set(video, ++this.uses);
  }

  private isKept(video: HTMLVideoElement): boolean {
    return this.isOnStage(video) || this.isNeeded(video);
  }

  private isNeeded(video: HTMLVideoElement): boolean {
    if (video === this.front || video === this.wanted || this.basics.includes(video) || this.isExpectedVideo(video)) return true;
    const clips = [...this.asked.keys(), ...(this.step ? [this.step.clip] : [])];
    return clips.some((clip) => this.neededPartsOf(clip).includes(video));
  }

  private isOnStage(video: HTMLVideoElement): boolean {
    if (video === this.front || video === this.wanted || video === this.headingHome || this.leavers.has(video)) return true;
    return this.step !== null && this.videosOf(this.step.clip).includes(video);
  }

  private isExpectedVideo(video: HTMLVideoElement): boolean {
    return [...this.expected].some((clip) => this.videosOf(clip).includes(video));
  }

  private isBasicVariant(video: HTMLVideoElement): boolean {
    return [REST_CLIP, TALK_CLIP].some((clip) => this.videosOf(clip).includes(video));
  }

  private get loadingBasics(): boolean {
    return this.basics.some((video) => this.loadingWhole.has(video));
  }

  private get basics(): HTMLVideoElement[] {
    return [REST_CLIP, TALK_CLIP].flatMap((clip) => this.videosOf(clip).slice(0, 1));
  }

  private begin(video: HTMLVideoElement): void {
    const supply = this.supplies.get(video)!;
    if (supply.begun) return;
    this.loading++;
    this.loadingWhole.add(video);
    if (this.basics.includes(video) || this.isExpectedVideo(video) || this.isBasicVariant(video)) void supply.connect();
    else supply.start();
  }

  private beginIfRoom(video: HTMLVideoElement): boolean {
    if (!this.makeRoom(video, this.supplies.get(video)?.size ?? GUESSED_BYTES)) return false;
    this.begin(video);
    return true;
  }

  private loadNextWhole(): void {
    while (!this.loadingBasics) {
      const hurried = this.hurried;
      const missingBasic = this.basics.find((video) => !this.hasBegun(video));
      if (hurried !== null && !missingBasic) {
        this.hurried = null;
        for (const video of this.videosFrom(this.partsOf(hurried).flatMap(({ files }) => files))) if (!this.hasBegun(video)) this.beginIfRoom(video);
      }
      if (this.loading >= this.loadsAtOnce) return;
      if (missingBasic) this.begin(missingBasic);
      else if (!this.beginNeeded() && !this.beginAhead()) return;
    }
  }

  private beginNeeded(): boolean {
    const asked = [...this.asked].reverse();
    const clips = [...this.expected, ...asked.filter(([, urgent]) => urgent).map(([clip]) => clip), ...asked.filter(([, urgent]) => !urgent).map(([clip]) => clip)];
    const next = clips.flatMap((clip) => this.neededPartsOf(clip)).find((video) => !this.hasBegun(video));
    return next !== undefined && this.beginIfRoom(next);
  }

  private beginAhead(): boolean {
    const waiting = [...this.expected, ...this.asked.keys()].some((clip) => this.neededPartsOf(clip).some((video) => !this.hasBegun(video)));
    if (waiting) return false;
    const basicFiles = [TALK_CLIP, REST_CLIP].flatMap((clip) => this.partsOf(clip).flatMap(({ files }) => files));
    const touchFiles = AHEAD_CLIPS.flatMap((clip) => this.partsOf(clip).map(({ files }) => files[0]));
    const spent = [...this.manifest.clips].filter(([clip, { lines }]) => lines && !this.expected.has(clip)).flatMap(([clip]) => this.videosOf(clip));
    return this.videosFrom([...basicFiles, ...touchFiles, ...this.videos.keys()]).some((video) => !this.hasBegun(video) && !spent.includes(video) && this.beginIfRoom(video));
  }

  private hasBegun(video: HTMLVideoElement): boolean {
    return this.supplies.get(video)?.begun ?? true;
  }

  private queueLoads(): void {
    if (this.keepsWholeFiles) return this.loadNext();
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
    if (this.lifetime.signal.aborted) return;
    if (this.keepsWholeFiles) return this.loadNextWhole();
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

  private pulseOf(video: HTMLVideoElement): Pulse {
    let pulse = this.pulses.get(video);
    if (!pulse) this.pulses.set(video, (pulse = { aliveAt: performance.now(), drawnAt: null, pictureTime: null, revivals: 0, still: false, seenTime: 0, runningAt: -Infinity, soughtAt: -Infinity }));
    return pulse;
  }

  private followPictures(video: HTMLVideoElement): void {
    if (!tellsPictures(video)) return;
    const follow = () => {
      video.requestVideoFrameCallback((_now, picture) => {
        if (this.lifetime.signal.aborted) return;
        const now = performance.now();
        Object.assign(this.pulseOf(video), { aliveAt: now, drawnAt: now, pictureTime: picture?.mediaTime ?? null, revivals: 0, still: false });
        follow();
      });
    };
    follow();
  }

  private watchPulse(): void {
    this.pulseTimer = window.setTimeout(() => {
      this.watchPulse();
      if (document.hidden) {
        this.startup = null;
        for (const pulse of this.pulses.values()) pulse.aliveAt = performance.now();
        return;
      }
      const awaitsGesture = this.gesture !== null && !this.gesture.signal.aborted;
      const starting = awaitsGesture ? null : this.watchStartup();
      if (awaitsGesture) this.startup = null;
      for (const video of new Set([this.front, this.wanted])) {
        if (!video || !video.src || video.ended || video === this.headingHome || video === starting) continue;
        const pulse = this.pulseOf(video);
        this.followTime(video, pulse);
        const quietMs = performance.now() - pulse.aliveAt;
        const speaking = (this.events.voiceTime?.(video) ?? null) !== null;
        const quiet = quietMs > (speaking ? QUIET_LIMIT_WHILE_SPEAKING_MS : QUIET_LIMIT_MS);
        pulse.still ||= quiet;
        if (video === this.front) this.reportMoving(!pulse.still && !video.paused);
        if (!quiet && !(video.paused && video === this.front && video === this.wanted)) continue;
        if (!awaitsGesture) this.revive(video, quietMs);
      }
    }, PULSE_CHECK_MS);
  }

  private watchStartup(): HTMLVideoElement | null {
    const video = this.wanted;
    if (!video || video === this.front || video.networkState !== HTMLMediaElement.NETWORK_LOADING ||
        !this.supplies.get(video)?.readsDirectly || video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      this.startup = null;
      return null;
    }
    const now = performance.now();
    if (this.startup?.video !== video) this.startup = { video, progressedAt: now };
    if (now - this.startup.progressedAt >= SILENT_DOWNLOAD_MS) {
      this.startup = null;
      this.trouble(video.dataset.file!, "timeout");
    }
    return video;
  }

  private followTime(video: HTMLVideoElement, pulse: Pulse): void {
    const { currentTime } = video;
    if (currentTime === pulse.seenTime) return;
    pulse.seenTime = currentTime;
    pulse.runningAt = performance.now();
    if (video === this.front && pulse.pictureTime !== null) return;
    Object.assign(pulse, { aliveAt: pulse.runningAt, revivals: 0, still: false });
  }

  private reportMoving(moving: boolean): void {
    if (moving === this.moving) return;
    this.moving = moving;
    this.events.onMoving?.(moving);
  }

  private revive(video: HTMLVideoElement, quietMs: number): void {
    const pulse = this.pulseOf(video);
    const runs = performance.now() - pulse.runningAt < QUIET_LIMIT_MS;
    const due = quietMs > RECONNECT_AFTER_MS && !runs ? 3 : quietMs > SEEK_AFTER_MS ? 2 : 1;
    const spoken = this.events.voiceTime?.(video) ?? null;
    const at = spoken ?? video.currentTime;
    const behind = at - this.pictureTime(video) > VOICE_LEAD_SECONDS;
    const mayCatchUp = spoken !== null && behind && performance.now() - pulse.soughtAt >= CATCH_UP_EVERY_MS;
    if (pulse.revivals >= due && !mayCatchUp) return;
    pulse.revivals = Math.max(pulse.revivals, due);
    if (this.supplies.get(video)?.arrived) {
      if (due === 3) {
        this.supplies.get(video)?.reconnect();
        Object.assign(pulse, { aliveAt: performance.now(), revivals: 0 });
      }
      if (due > 1 || behind) {
        pulse.soughtAt = performance.now();
        video.currentTime = at;
      }
    }
    void video.play().catch((error) => {
      this.noteRefusal(error);
      const { step } = this;
      if (step && video === this.wanted && error instanceof DOMException && error.name === "NotAllowedError") this.recover(step, video.dataset.file!, error);
    });
  }

  private noteRefusal(error: unknown): void {
    this.refusal = error instanceof Error ? error.name : "Error";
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
    if (step.once && this.isScripted(step.clip)) return this.awaitOwnLinesEnd(step, video);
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

  private awaitOwnLinesEnd(step: ClipStep, video: HTMLVideoElement): void {
    const from = video.currentTime;
    this.endingTimer = window.setTimeout(() => {
      const movedOn = video.currentTime > from && video.currentTime < video.duration;
      if (movedOn) this.awaitOwnLinesEnd(step, video);
      else this.end(step, video);
    }, (video.duration - from) * 1000 + ENDING_GRACE_MS);
  }

  private end(step: ClipStep, video: HTMLVideoElement): void {
    this.endedVideo = video;
    this.events.onEnded(step);
  }

  private beginNextLap(step: ClipStep, video: HTMLVideoElement, msLeft: number): void {
    const source = this.sourceOf(step)!;
    const { rotation } = source;
    const file = rotation.next(this.choicesOf(source));
    if (this.videos.get(file) !== video) return void this.play(step, file);
    this.endingTimer = window.setTimeout(() => this.awaitEnding(step, video), msLeft + HANDOFF_MS);
  }

  private bringForward(video: HTMLVideoElement, leaving: HTMLVideoElement | null, cut: boolean, leavesOwnLines: boolean): void {
    this.front = video;
    this.headingHome = null;
    this.markUsed(video);
    if (leaving) this.leavers.add(leaving);
    video.style.zIndex = String(++this.depth);
    video.style.opacity = "";
    const restOthers = () => {
      if (this.front !== video) return;
      for (const other of this.videos.values()) this.restIfUnused(other);
      this.leavers.clear();
      this.tidy();
    };
    if (!leaving || cut) {
      this.bridge?.release();
      if (!leaving) return restOthers();
      return void nextFrame(video, this.lifetime.signal).then(restOthers);
    }
    if (this.bridge?.carry(leaving, video, restOthers, leavesOwnLines)) return leaving.pause();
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
      this.askForAll(video);
      void video.play().then(() => {
        if (turn !== this.turn) return;
        listening.abort();
        void this.play(step, file);
      }, () => {});
    };
    for (const type of GESTURE_EVENTS) window.addEventListener(type, retry, { capture: true, signal: listening.signal });
    this.events.onBlocked?.();
  }

  private askForAll(asked: HTMLVideoElement): void {
    if (!this.keepsWholeFiles) return;
    for (const video of this.videos.values()) {
      if (video === asked || !video.paused || !video.src) continue;
      video.play().catch(() => {});
      video.pause();
    }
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
    if (wasWanted) {
      this.turn++;
      this.playAttempt.abort();
    }
    this.discard(video);
    for (const source of this.sources.filter(({ files }) => files.includes(file))) {
      source.files = source.files.filter((other) => other !== file);
      if (source.files.length === 0) this.events.onLost(source.clip, source.part, failure);
    }
    if (wasWanted && this.wanted === video && this.step && this.sourceOf(this.step)) void this.show(this.step);
    if (this.keepsWholeFiles) this.loadNext();
  }

  private sourceOf({ clip, part }: ClipStep): ClipSource | undefined {
    return this.sources.find((source) => source.clip === clip && source.part === part && source.files.length > 0);
  }

  private discard(video: HTMLVideoElement): void {
    this.supplies.get(video)?.dispose();
    this.supplies.delete(video);
    this.leavers.delete(video);
    this.usedAt.delete(video);
    if (this.loadingWhole.delete(video)) this.loading--;
    for (const fade of video.getAnimations()) fade.cancel();
    video.pause();
    video.remove();
    video.removeAttribute("src");
    video.load();
  }
}
