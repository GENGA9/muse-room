// @ts-nocheck
import { createElement } from "../desktop/dom";
import { BufferGauge, secondsAhead, tellsBuffer } from "./buffer-gauge";
import { REST_CLIP, TALK_CLIP } from "./clip-choice";
import type { ClipManifest } from "./clip-manifest";
import { ClipRotation } from "./clip-rotation";
import type { ClipPart, ClipStep } from "./clip-scene";
import { AHEAD_LIMIT_BYTES, chooseReleases, SHELF_LIMIT_BYTES } from "./clip-shelf";
import { ClipSupply, type Detour, DownloadMeter, type FileOrigin, SILENT_DOWNLOAD_MS, type ReadFailure, type Supply } from "./clip-supply";
import type { PoseBridge } from "./pose-bridge";
import { type ReelLoss, ReelSupply } from "./reel-supply";
import type { PartClock } from "./script-performance";
import { type Moment, ShowJournal, type StallNote } from "./show-journal";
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
const WEB_SCHEMES: ReadonlySet<string> = new Set(["http", "https"]);
const STREAMED_AHEAD_CLIPS = [...AHEAD_CLIPS, "pat"];
const PART_ORDER: readonly ClipPart[] = ["enter", "main", "exit"];
const REEL_SUFFIX = ".joined";
const PULSE_CHECK_MS = 200;
const QUIET_LIMIT_MS = 1000;
const QUIET_LIMIT_WHILE_SPEAKING_MS = 400;
const SEEK_AFTER_MS = 3000;
const RECONNECT_AFTER_MS = 6000;
const PICTURE_LAG_SECONDS = 0.25;
const VOICE_LEAD_SECONDS = 0.2;
const CATCH_UP_EVERY_MS = 1000;
const LONGEST_PICTURE_LAG_SECONDS = 1;
const CATCH_UP_RATE = 4;
const LONGEST_CATCH_UP_STEP_SECONDS = 0.4;
const FOLLOWED_CLOSELY_MS = 500;
const RESCUE_SEEKS = 2;
const STEADY_MS = 2000;
const RESTART_AFTER_MS = 8000;
const LATE_PICTURE_MS = 250;
const PLAY_REFUSED = "NotAllowedError";
const HELD_BACK_MS = 2000;
const FILL_SILENCE_MS = 6000;
const LONGEST_HOLD_MS = 3500;
const HOLD_CHECK_MS = 50;
const TRUSTED_RATE_SHARE = 0.8;
const STOPPED_GROWING_MS = 1000;
const FAST_LINE_RATE = 2.5;
const HEAD_START_SECONDS = 3;
const PLAYABLE_AHEAD_SECONDS = 1;
const LONGEST_UNSEEN_MS = 5000;
const UNSEEN_PICTURE_LIMIT_MS = 600;
const UNSEEN_PICTURE_CHECK_MS = 50;
const REVIVAL_GAPS_MS = [0, 2000, 30_000, 120_000, 600_000];
const REPLAY_AFTER_MS = 250;
const KICK_AFTER_MS = 800;
const KICK_EVERY_MS = 1000;
const HANDOFF_SETTLE_MS = 600;
const REEL_START_LIMIT_MS = 2500;
const REEL_HOME_LEAD_SECONDS = 1;
const SHORTEST_PART_CHECK_MS = 20;
const TROUBLE_EVENTS = ["waiting", "stalled"] as const;
const STREAM_EVENTS = ["progress", "suspend", "loadeddata", "canplaythrough"] as const;
const DIRECT_EVENTS = ["loadedmetadata", ...STREAM_EVENTS] as const;

export interface ClipPlayerEvents {
  onShown(step: ClipStep, video: ShownVideo): void;
  onEnded(step: ClipStep): void;
  onLost(clip: string, part: ClipPart, failure: ReadFailure): void;
  onStranded?(clip: string, failure: ReadFailure): void;
  onRevived?(): void;
  onBlocked?(): void;
  onRetrying?(): void;
  onSubstituted?(failure: ReadFailure): void;
  onMoving?(moving: boolean): void;
  onArrived?(): void;
  voiceTime?(video: ShownVideo): number | null;
  isExpected?(clip: string): boolean;
}

export interface ShownVideo extends PartClock {
  readonly dataset: { file?: string };
}

export type FileWay = "whole" | "direct" | "cutOff";

export interface CutFiles {
  files: ReadonlyMap<string, string>;
  wanted: boolean;
  joined?: boolean;
}

export interface PartBuffer {
  seconds: number;
  duration: number | null;
  whole: boolean;
}

export interface StallCount {
  times: number;
  ms: number;
}

export interface ShowSupply {
  cut: boolean;
  prepared: PartBuffer[];
  starved: StallCount;
  choked: StallCount;
}

type Stall = "starved" | "choked";

export interface FileDetour extends Detour {
  file: string;
}

export interface ClipVitals {
  file: string | null;
  paused: boolean;
  readyState: number;
  quietMs: number | null;
  refusal: string | null;
  files: number;
  bytes: number;
  way: FileWay;
  attached: number;
  running: number;
  address?: FileOrigin;
  held?: boolean;
  detours?: FileDetour[];
}

export interface ShowRecord {
  startedAt: number;
  firstPictureMs: number | null;
  drawn: number;
  dropped: number | null;
  longestStillMs: number;
  seeks: number;
  clockStoppedMs: number;
  longestBlockMs: number;
  connected: number;
  finished: boolean;
  running: boolean;
  elapsedMs?: number;
  supply?: ShowSupply;
  joined?: boolean;
  joinLoss?: ReelLoss | null;
  stalls?: StallNote[];
  held?: boolean;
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
  steadySince: number;
  rescues: number;
  told: { seconds: number; at: number } | null;
  kickedAt: number;
}

interface Reel {
  clip: string;
  file: string;
  video: HTMLVideoElement;
  supply: ReelSupply;
  loss: ReelLoss | null;
}

interface ReelPlace {
  video: HTMLVideoElement;
  from: number;
}

interface PictureCount {
  drawn: number;
  dropped: number;
}

function countPictures(video: HTMLVideoElement): PictureCount | null {
  if (typeof video.getVideoPlaybackQuality !== "function") return null;
  const { totalVideoFrames, droppedVideoFrames } = video.getVideoPlaybackQuality();
  return { drawn: totalVideoFrames - droppedVideoFrames, dropped: droppedVideoFrames };
}

class ShowMeter {
  private readonly startedAt = performance.now();
  private shownAt: number | null = null;
  private lastPictureAt: number | null = null;
  private part: { video: HTMLVideoElement; before: PictureCount | null } | null = null;
  private counted: PictureCount | null = null;
  private told = 0;
  private longestStillMs = 0;
  private closedAt: number | null = null;
  private readonly stalls: Record<Stall, StallCount> = { starved: { times: 0, ms: 0 }, choked: { times: 0, ms: 0 } };
  private stall: Stall | null = null;
  seeks = 0;
  clockStoppedMs = 0;
  longestBlockMs = 0;
  connected = 0;
  finished = false;
  private held: boolean | null = null;
  readonly journal = new ShowJournal();

  constructor(
    readonly clip: string,
    private readonly cut: boolean,
    private readonly prepared: PartBuffer[],
    private readonly joining: Pick<ShowRecord, "joined" | "joinLoss"> = {},
  ) {}

  get running(): boolean {
    return this.closedAt === null;
  }

  get record(): ShowRecord {
    const { startedAt, shownAt, longestStillMs, seeks, clockStoppedMs, longestBlockMs, connected, finished, running, cut, prepared, stalls } = this;
    const pictures = this.pictures();
    return {
      startedAt,
      firstPictureMs: shownAt === null ? null : shownAt - startedAt,
      drawn: pictures?.drawn ?? this.told,
      dropped: pictures?.dropped ?? null,
      longestStillMs,
      seeks,
      clockStoppedMs,
      longestBlockMs,
      connected,
      finished,
      running,
      elapsedMs: (this.closedAt ?? performance.now()) - startedAt,
      supply: { cut, prepared, starved: { ...stalls.starved }, choked: { ...stalls.choked } },
      ...this.joining,
      stalls: this.journal.stalls,
      ...(this.held !== null && { held: this.held }),
    };
  }

  noteSource(held: boolean): void {
    this.held = held && this.held !== false;
  }

  noteStall(stall: Stall | null, ms: number): void {
    if (stall) {
      if (stall !== this.stall) this.stalls[stall].times++;
      this.stalls[stall].ms += ms;
    }
    this.stall = stall;
  }

  follow(video: HTMLVideoElement): void {
    if (this.part?.video === video) return;
    this.counted = this.pictures();
    this.part = { video, before: countPictures(video) };
  }

  shown(): void {
    const now = performance.now();
    this.shownAt ??= now;
    this.lastPictureAt ??= now;
  }

  picture(now: number): void {
    this.told++;
    this.stillUntil(now);
    if (this.lastPictureAt !== null) this.lastPictureAt = now;
  }

  stillUntil(now: number): void {
    if (!this.running || this.finished || this.lastPictureAt === null) return;
    this.longestStillMs = Math.max(this.longestStillMs, now - this.lastPictureAt);
  }

  close(): void {
    if (!this.running) return;
    this.journal.close();
    this.counted = this.pictures();
    this.part = null;
    this.closedAt = performance.now();
  }

  private pictures(): PictureCount | null {
    const now = this.part && countPictures(this.part.video);
    if (!now) return this.counted;
    const { before } = this.part!;
    const restarted = before === null || now.drawn + now.dropped < before.drawn + before.dropped;
    const from = restarted ? { drawn: 0, dropped: 0 } : before;
    return {
      drawn: (this.counted?.drawn ?? 0) + now.drawn - from.drawn,
      dropped: (this.counted?.dropped ?? 0) + now.dropped - from.dropped,
    };
  }
}

interface ClipSource {
  clip: string;
  part: ClipPart;
  files: string[];
  wide: string[];
  cut: string[] | null;
  reel: string[] | null;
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

function stoppedLoading({ networkState }: HTMLVideoElement): boolean {
  return networkState !== HTMLMediaElement.NETWORK_LOADING;
}

function canStart(video: HTMLVideoElement): boolean {
  return canPlayThrough(video) || (stoppedLoading(video) && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA);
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

function listSources({ clips }: ClipManifest, cuts: CutFiles | null): ClipSource[] {
  return [...clips].flatMap(([clip, { file, variants, enter, exit }]) => {
    const source = (part: ClipPart, wide: string[]): ClipSource => {
      const cut = cuts && wide.every((name) => cuts.files.has(name)) ? wide.map((name) => cuts.files.get(name)!) : null;
      return { clip, part, files: cut && cuts?.wanted ? cut : wide, wide, cut, reel: null, rotation: new ClipRotation() };
    };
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
  private readonly supplies = new Map<HTMLVideoElement, Supply>();
  private readonly reels = new Map<string, Reel>();
  private readonly reelPlaces = new WeakMap<object, ReelPlace>();
  private readonly unstarted: HTMLVideoElement[] = [];
  private loading = 0;
  private hurried: string | null = null;
  private readonly expected = new Set<string>();
  private readonly postponed = new Set<string>();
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
  private raisedUnseen: { video: HTMLVideoElement; at: number } | null = null;
  private toldPictures = false;
  private shownAt = -Infinity;
  private called: string | null = null;
  private readsDirectlyWell = false;
  private readonly nudged = new Set<HTMLVideoElement>();
  private onFirstPicture: (() => void) | null = null;
  private meterOfShow: ShowMeter | null = null;
  private readonly fetchesLater: boolean;
  private readonly playable = new Set<HTMLVideoElement>();
  private readonly silences = new Map<HTMLVideoElement, number>();
  private readonly requested = new Set<string>();
  private readonly shownClips = new Set<string>();
  private readonly stranded = new Map<HTMLVideoElement, number>();
  private readonly revivals = new Map<HTMLVideoElement, number>();
  private readonly failingSince = new Map<HTMLVideoElement, number>();
  private comebacks = 0;
  private revivalTimer: number | undefined;
  private readonly gauge = new BufferGauge();
  private kicking = false;
  private reelClock: { video: HTMLVideoElement; clock: ShownVideo; from: number } | null = null;
  private cutWanted: boolean;
  private isCrowded = false;
  private holding: HTMLVideoElement | null = null;
  private awaitedPart: HTMLVideoElement | null = null;
  private pastShow: ShowRecord | null = null;

  constructor(
    layer: HTMLElement,
    private readonly manifest: ClipManifest,
    address: string | ((file: string) => string),
    private readonly events: ClipPlayerEvents,
    private readonly bridge: PoseBridge | null = null,
    private readonly findWay: typeof findWayHome = findWayHome,
    private readonly loadsAtOnce = Infinity,
    private readonly keepsWholeFiles = false,
    private readonly streamsOnDemand = false,
    cuts: CutFiles | null = null,
  ) {
    this.cutWanted = cuts?.wanted ?? false;
    this.fetchesLater = keepsWholeFiles || streamsOnDemand;
    this.sources = listSources(manifest, cuts);
    const cutFiles = new Set(this.sources.flatMap(({ cut }) => cut ?? []));
    const urlOf = (file: string) => (typeof address === "string" ? new URL(file, address).href : address(file));
    const createVideo = (file: string, cut: boolean) => {
      const video = createElement("video", { muted: true, playsInline: true, preload: "auto", tabIndex: -1 });
      video.dataset.file = file;
      if (cut) video.dataset.cut = "";
      video.style.opacity = "0";
      video.disablePictureInPicture = true;
      video.addEventListener("ended", () => this.finish(video));
      video.addEventListener("error", () => this.trouble(file, String(video.error?.code ?? "")));
      if (cut) for (const type of TROUBLE_EVENTS) video.addEventListener(type, () => this.noteMoment(video, type));
      if (cut) video.addEventListener("pause", () => this.notePause(video));
      return video;
    };
    for (const file of new Set([...this.sources.flatMap(({ wide }) => wide), ...cutFiles])) {
      const video = createVideo(file, cutFiles.has(file));
      video.addEventListener("progress", () => {
        if (this.startup?.video === video) this.startup.progressedAt = performance.now();
      });
      if (streamsOnDemand) for (const type of STREAM_EVENTS) video.addEventListener(type, () => this.streamMoved(video));
      if (keepsWholeFiles) for (const type of DIRECT_EVENTS) video.addEventListener(type, () => this.directMoved(video));
      this.supplies.set(video, this.supply(video, file, urlOf(file)));
      this.videos.set(file, video);
      layer.append(video);
      this.followPictures(video);
    }
    if (keepsWholeFiles && cuts?.joined) {
      for (const clip of manifest.clips.keys()) {
        const reel = this.createReel(clip, urlOf, (file) => createVideo(file, true));
        if (reel) layer.append(reel.video);
      }
    }
    for (const [clip, { lines }] of manifest.clips) if (lines && (events.isExpected?.(clip) ?? true)) this.expected.add(clip);
    document.addEventListener("visibilitychange", () => { this.startup = null; }, { signal: this.lifetime.signal });
    if (this.fetchesLater) this.watchConnection();
    this.queueLoads();
    this.watchPulse();
    const playedOnce = bridge && !keepsWholeFiles ? [...manifest.clips.values()].filter(({ loop, lines }) => !loop && !lines) : [];
    this.unstudied = [...new Set(playedOnce.flatMap(({ file, variants }) => [file, ...variants]))];
  }

  async show(step: ClipStep | null): Promise<void> {
    this.step = step;
    const source = step && this.sourceOf(step);
    if (step && source) return this.play(step, this.fileFor(step, source));
    this.turn++;
    this.playAttempt.abort();
    this.wanted = null;
    this.startup = null;
    window.clearTimeout(this.endingTimer);
    this.stayAway();
  }

  isReady(clip: string): boolean {
    if (this.keepsWholeFiles) {
      const sources = this.partsOf(clip);
      const isOn = this.front !== null && this.frontClip === clip && this.step?.clip === clip;
      const mayFollow = (file: string) => (this.supplyOf(file)?.readsDirectly ?? false) && !this.isStranded(file);
      const mayComeLater = (part: ClipPart, at: number) => isOn || (at > 0 && (part === "exit" || !this.fillsBoth(clip)));
      return sources.length > 0 && sources.every(({ files, part }, at) => files.some((file) => this.isHere(file) || (mayComeLater(part, at) && mayFollow(file))));
    }
    if (this.streamsOnDemand) {
      const sources = this.partsOf(clip).filter(({ files }) => files.length > 0);
      return sources.length > 0 && sources.every(({ files }) => files.some((file) => this.isPlayable(file)));
    }
    const videos = this.videosOf(clip);
    return videos.length > 0 && videos.every(canPlayThrough);
  }

  isOutOfReach(clip: string): boolean {
    return this.partsOf(clip).some(({ files }) => files.length > 0 && files.every((file) => this.isStranded(file)));
  }

  isOnDemand(clip: string): boolean {
    const sources = this.keepsWholeFiles ? this.partsOf(clip) : [];
    return sources.length > 0 && sources.every(({ files }) => files.some((file) => this.supplyOf(file)?.readsDirectly));
  }

  msUntilReady(clip: string): number | null {
    if (!this.keepsWholeFiles) return null;
    if (this.videosOf(clip).some((video) => this.silences.has(video))) return this.msUntilFilled(clip) ?? 0;
    let bytes = 0;
    for (const video of this.videosOf(clip)) {
      const left = this.supplies.get(video)!.bytesLeft;
      if (left === null) return null;
      bytes += left;
    }
    return bytes === 0 ? 0 : this.meter.msFor(bytes);
  }

  pictureTime(shown: ShownVideo): number {
    const place = this.reelPlaces.get(shown);
    return place ? this.timeOfPicture(place.video) - place.from : this.timeOfPicture(shown as HTMLVideoElement);
  }

  noteVoice(): void {
    if (this.front && this.isScripted(this.frontClip)) this.noteMoment(this.front, "voice");
  }

  private timeOfPicture(video: HTMLVideoElement): number {
    const pulse = this.keepsWholeFiles ? this.pulses.get(video) : undefined;
    const { currentTime } = video;
    if (!pulse) return currentTime;
    const { pictureTime: shown, told } = pulse;
    const lags = shown !== null && currentTime - shown > PICTURE_LAG_SECONDS;
    const reached = lags ? Math.max(shown, currentTime - LONGEST_PICTURE_LAG_SECONDS) : currentTime;
    const now = performance.now();
    const sinceTold = told ? now - told.at : Infinity;
    const step = Math.min(LONGEST_CATCH_UP_STEP_SECONDS, (sinceTold / 1000) * CATCH_UP_RATE);
    const seconds = told && sinceTold <= FOLLOWED_CLOSELY_MS ? Math.min(reached, told.seconds + step) : reached;
    pulse.told = { seconds, at: now };
    return seconds;
  }

  get showRecord(): ShowRecord | null {
    return this.meterOfShow?.record ?? null;
  }

  get pastShowRecord(): ShowRecord | null {
    return this.pastShow;
  }

  useCut(wanted: boolean): void {
    if (wanted === this.cutWanted) return;
    this.cutWanted = wanted;
    this.fitSources();
  }

  get stillMs(): number {
    const { front } = this;
    if (!front) return 0;
    const { drawnAt, runningAt } = this.pulseOf(front);
    const movedAt = this.toldPictures ? (drawnAt ?? this.shownAt) : runningAt;
    return performance.now() - Math.max(movedAt, this.shownAt);
  }

  isStarting(clip: string): boolean {
    const { wanted } = this;
    return this.step?.clip === clip && wanted !== null && wanted !== this.front && wanted.src !== "" && wanted.readyState > 0 && !this.stranded.has(wanted) && !this.awaitsGesture;
  }

  receivedShare(clip: string): number | null {
    if (!this.keepsWholeFiles) return null;
    const filled = this.filledShare(clip);
    if (filled !== null) return filled;
    let received = 0;
    let total = 0;
    for (const video of this.videosOf(clip)) {
      const { size, bytesLeft } = this.supplies.get(video)!;
      if (size === null) return null;
      total += size;
      received += bytesLeft === null ? 0 : size - bytesLeft;
    }
    return total === 0 ? null : received / total;
  }

  isArriving(clip: string): boolean {
    return this.videosOf(clip).some((video) => this.loadingWhole.has(video));
  }

  get vitals(): ClipVitals {
    const { front } = this;
    const pulse = front && this.pulses.get(front);
    const since = pulse ? (pulse.drawnAt ?? (Number.isFinite(pulse.runningAt) ? pulse.runningAt : null)) : null;
    const held = [...this.supplies.values()];
    const { attached } = this;
    const detours = [...this.supplies].flatMap(([{ dataset }, { detour }]) => (detour && detour.kind !== "elsewhere" ? [{ file: dataset.file!, ...detour }] : []));
    const way = held.some(({ isCutOff }) => isCutOff) ? "cutOff" : held.some(({ readsDirectly }) => readsDirectly) ? "direct" : "whole";
    return {
      file: front?.dataset.file ?? null,
      paused: front?.paused ?? true,
      readyState: front?.readyState ?? 0,
      quietMs: since === null ? null : performance.now() - since,
      refusal: this.refusal,
      files: held.filter(({ arrived }) => arrived).length,
      bytes: held.reduce((sum, { heldBytes }) => sum + heldBytes, 0),
      way,
      attached: attached.length,
      running: attached.filter(({ paused }) => !paused).length,
      ...((way !== "whole" || front) && { address: held[0]?.origin }),
      ...(front && { held: this.isHeld(front) }),
      ...(detours.length > 0 && { detours }),
    };
  }

  ask(clip: string, urgent: boolean): void {
    if (!this.fetchesLater || this.videosOf(clip).length === 0) return;
    this.called = clip;
    if (this.hasEveryPart(clip)) return queueMicrotask(() => this.seatDirect());
    const hurry = urgent || this.asked.get(clip) === true;
    this.asked.delete(clip);
    this.asked.set(clip, hurry);
    if (hurry) this.clearTheLine();
    if (hurry && this.keepsWholeFiles) this.beginTogether(clip);
    if (this.streamsOnDemand) this.wakeStopped(clip);
    this.loadNext();
  }

  forgo(clip: string): void {
    if (!this.fetchesLater) return;
    this.expected.delete(clip);
    if (this.hurried === clip) this.hurried = null;
    if (this.keepsWholeFiles) return this.tidy();
    if (this.requested.has(clip)) return this.ask(clip, false);
    for (const video of this.videosOf(clip)) if (this.loadingWhole.has(video) && !this.isKept(video)) this.putDown(video);
    this.loadNext();
  }

  postpone(clip: string): void {
    if (!this.keepsWholeFiles) return this.forgo(clip);
    this.expected.delete(clip);
    if (this.hurried === clip) this.hurried = null;
    if (this.videosOf(clip).some((video) => this.supplies.get(video)?.begun)) this.postponed.add(clip);
    this.loadNext();
  }

  warm(clip: string): void {
    this.postponed.delete(clip);
    const reel = this.reels.get(clip);
    if (reel?.loss === "cutOff") {
      reel.loss = null;
      this.fitSources();
    }
    for (const video of this.videosOf(clip)) this.stranded.delete(video);
    if (this.fetchesLater) {
      if (!this.expected.has(clip)) this.requested.add(clip);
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
    this.reviveStranded();
    for (const pulse of this.pulses.values()) pulse.aliveAt = performance.now();
    const video = this.front;
    if (!video || !video.paused || video !== this.wanted || video === this.headingHome) return;
    void video.play().catch((error) => {
      this.noteRefusal(error);
      if (this.front === video && this.step) this.recover(this.step, video.dataset.file!, error);
    });
  }

  dispose(): void {
    this.meterOfShow?.close();
    this.turn++;
    this.lifetime.abort();
    this.playAttempt.abort();
    this.gesture?.abort();
    window.clearTimeout(this.retryTimer);
    window.clearTimeout(this.pulseTimer);
    window.clearTimeout(this.revivalTimer);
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
    this.postponed.clear();
    this.asked.clear();
    this.leavers.clear();
    this.usedAt.clear();
    this.stranded.clear();
    this.revivals.clear();
    this.failingSince.clear();
    this.requested.clear();
    this.shownClips.clear();
    this.onFirstPicture = null;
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
    this.measureShow(step);
    if (this.stranded.has(video)) return this.standStill();
    const reel = this.reelOn(video);
    if (reel && this.runsInto(reel)) return this.runOn(step, video);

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
      this.stopWatchingSilence(video);
      this.seatDirect();
      if (this.isScripted(step.clip)) this.lightenStage(step);
      await supply.connect();
    } else if (this.streamsOnDemand) this.begin(video);
    else supply.start();
    if (turn !== this.turn) return;
    if (continues && this.fillsFirst(video)) await this.holdForBuffer(video, signal);
    if (turn !== this.turn) return;
    if (video !== leaving || replays) await rewind(video, signal);
    if (turn !== this.turn) return;
    const firstFrameReady = video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
    this.pulseOf(video).aliveAt = performance.now();
    if (this.isScripted(step.clip)) {
      this.meterOfShow?.follow(video);
      this.meterOfShow?.noteSource(this.isHeld(video));
    }
    if (reel) this.watchReelStart(reel, turn);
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
    this.raisedUnseen = told === false ? { video, at: performance.now() } : null;
    if (this.called === step.clip) this.called = null;
    if (this.supplies.get(video)?.readsDirectly) this.playable.add(video);

    if (video !== leaving) this.bringForward(step, video, leaving, continues, leavesOwnLines);
    this.frontClip = step.clip;
    this.expected.delete(step.clip);
    this.postponed.delete(step.clip);
    this.awaitEnding(step, video);
    this.moving = true;
    if (this.isScripted(step.clip)) this.meterOfShow?.shown();
    if (continues) this.noteMoment(video, "part");
    this.events.onShown(step, reel ? this.clockOf(reel, step) : video);
    if (this.mayStudy(step)) void this.studyWaysHome();
    if (!this.streamsOnDemand) return;
    this.shownClips.add(step.clip);
    this.loadNext();
  }

  private measureShow({ clip }: ClipStep): void {
    if (!this.isScripted(clip)) return this.meterOfShow?.close();
    if (this.meterOfShow?.running && this.meterOfShow.clip === clip) return;
    this.meterOfShow?.close();
    this.pastShow = this.meterOfShow?.record ?? this.pastShow;
    const reel = this.reels.get(clip);
    const joining = reel ? { joined: reel.loss === null && this.showsReel(clip), joinLoss: reel.loss } : {};
    this.meterOfShow = new ShowMeter(clip, this.isAllCut(clip), this.openingOf(clip).map((video) => this.bufferOf(video)), joining);
  }

  private nextPartOf({ clip, part }: ClipStep): HTMLVideoElement[] {
    const later = this.partsOf(clip).filter((source) => PART_ORDER.indexOf(source.part) > PART_ORDER.indexOf(part));
    return this.videosFrom(later.slice(0, 1).flatMap(({ files }) => files));
  }

  private lightenStage(step: ClipStep): void {
    const next = this.nextPartOf(step);
    const home = this.runsAlone ? [] : this.basics.slice(0, 1);
    const staying = new Set([this.front, this.wanted, this.headingHome, ...next, ...this.leavers, ...home]);
    const mayDetach = this.refusal !== PLAY_REFUSED;
    if (mayDetach) for (const [video, supply] of this.supplies) if (supply.arrived && !staying.has(video)) supply.disconnect();
    if (this.front === this.wanted) next.forEach((video) => this.reattach(video));
    if (this.meterOfShow) this.meterOfShow.connected = Math.max(this.meterOfShow.connected, this.attached.length);
  }

  private get attached(): HTMLVideoElement[] {
    return [...this.videos.values()].filter(({ src }) => src);
  }

  private reattach(video: HTMLVideoElement): void {
    const supply = this.supplies.get(video);
    if (supply?.arrived && supply.canUnlock) void supply.connect();
  }

  private seatDirect(): void {
    if (!this.keepsWholeFiles) return;
    const { front, wanted } = this;
    const changes = front !== null && wanted !== null && front !== wanted;
    const onStage = new Set([front, wanted, ...(changes ? [] : this.leavers)]);
    const settled = this.leavers.size === 0 && wanted !== null && (front === wanted || this.stranded.has(wanted));
    const next = settled ? this.nextDirects() : this.preparedCuts();
    for (const [video, supply] of this.supplies) if (supply.readsDirectly && !next.includes(video) && !onStage.has(video)) this.unseat(video);
    for (const video of settled ? next : []) this.seat(video);
    if (settled && front === wanted) this.seatHeld();
  }

  private seatHeld(): void {
    const { step } = this;
    if (!step || this.isScripted(step.clip)) return;
    const seated = this.heldSeats(step);
    const mayDetach = this.refusal !== PLAY_REFUSED;
    for (const [video, supply] of this.supplies) {
      if (!supply.arrived || video === this.front) continue;
      if (seated.has(video)) void supply.connect();
      else if (mayDetach) this.unseat(video);
    }
  }

  private heldSeats(step: ClipStep): ReadonlySet<HTMLVideoElement | null> {
    const awaitsReel = [...this.expected].some((clip) => this.showsReel(clip));
    const usual = this.videosOf(step.clip === REST_CLIP ? TALK_CLIP : REST_CLIP).filter((video) => this.supplies.get(video)?.arrived);
    const following = this.nextPartOf(step);
    const next = following.length > 0 ? following : usual.slice(0, awaitsReel ? 0 : 1);
    return new Set([this.headingHome, ...[...this.expected].flatMap((clip) => this.videosOf(clip)), ...next]);
  }

  private isHeld(video: HTMLVideoElement): boolean {
    return this.supplies.get(video)?.playsHeld ?? false;
  }

  private seat(video: HTMLVideoElement): void {
    if (this.playable.has(video) || this.silences.has(video)) return;
    const supply = this.supplies.get(video)!;
    void supply.connect();
    if (!supply.isRetrying) this.watchSilence(video);
  }

  private preparedCuts(): HTMLVideoElement[] {
    const clips = new Set([...(this.step ? [this.step.clip] : []), ...this.expected]);
    return [...clips].filter((clip) => this.fillsBoth(clip)).flatMap((clip) => this.openingOf(clip)).filter(({ src }) => src !== "");
  }

  private unseat(video: HTMLVideoElement): void {
    if (!this.supplies.get(video)?.disconnect()) return;
    this.forgetStream(video);
    this.pulses.delete(video);
    video.style.opacity = "0";
  }

  private nextDirects(): HTMLVideoElement[] {
    const { step } = this;
    if (!step || this.runsAlone) return [];
    const usable = (video: HTMLVideoElement) => video !== this.front && !this.stranded.has(video);
    const reads = (video: HTMLVideoElement) => this.supplies.get(video)?.readsDirectly ?? false;
    const following = this.nextPartOf(step).find(usable) ?? (this.isScripted(step.clip) ? this.videosOf(REST_CLIP).find(usable) : undefined);
    if (following) return reads(following) ? [following] : [];
    const usual = step.clip === REST_CLIP ? TALK_CLIP : REST_CLIP;
    const called = this.called === null ? [] : [this.called];
    const awaitsReel = [...this.expected].some((clip) => this.showsReel(clip));
    const clips = awaitsReel ? called : [...this.expected, ...called, usual, ...AHEAD_CLIPS, ...this.manifest.clips.keys()];
    const openings = clips.filter((clip) => clip !== step.clip).map((clip) => this.videosFrom(this.partsOf(clip)[0]?.files ?? []));
    const leastUsed = (videos: HTMLVideoElement[]) => videos.filter(usable).sort((one, other) => (this.usedAt.get(one) ?? 0) - (this.usedAt.get(other) ?? 0)).slice(0, 1);
    const next = openings.flatMap(leastUsed).find(reads);
    if (!next) return [];
    const greeting = [...this.expected].find((clip) => this.fillsBoth(clip) && this.openingOf(clip)[0] === next);
    return greeting === undefined ? [next] : this.openingOf(greeting).filter((video) => usable(video) && reads(video));
  }

  private directMoved(video: HTMLVideoElement): void {
    if (!this.silences.has(video) || !this.supplies.get(video)?.readsDirectly) return;
    const fills = this.fillsFirst(video);
    const grew = this.gauge.note(video);
    if (fills ? this.isFilled(video) || this.leadsSafely(video) : canStart(video)) return this.welcomeDirect(video);
    const needsNudge = video.networkState === HTMLMediaElement.NETWORK_IDLE && !this.nudged.has(video);
    if (needsNudge) this.nudge(video);
    if (needsNudge || grew || !fills || !tellsBuffer(video)) this.watchSilence(video);
  }

  private fillsFirst(video: HTMLVideoElement): boolean {
    if (!this.keepsWholeFiles || !this.supplies.get(video)?.readsDirectly) return false;
    return this.sources.some(({ clip, files }) => this.isScripted(clip) && files.includes(video.dataset.file!));
  }

  private isFilled(video: HTMLVideoElement): boolean {
    return tellsBuffer(video) ? hasWholeBuffer(video) : canStart(video);
  }

  private leadsSafely(video: HTMLVideoElement): boolean {
    const rate = this.gauge.secondsPerSecond(video);
    return rate !== null && rate >= FAST_LINE_RATE && video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA && secondsAhead(video) >= HEAD_START_SECONDS;
  }

  private keepsPace(video: HTMLVideoElement): boolean {
    const rate = this.gauge.secondsPerSecond(video);
    if (rate === null || video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) return false;
    return secondsAhead(video) >= video.duration * (1 - rate * TRUSTED_RATE_SHARE);
  }

  private takesNoMore(video: HTMLVideoElement): boolean {
    if (video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA || secondsAhead(video) < PLAYABLE_AHEAD_SECONDS) return false;
    return this.gauge.msSinceGrowth(video) >= STOPPED_GROWING_MS;
  }

  private async holdForBuffer(video: HTMLVideoElement, signal: AbortSignal): Promise<void> {
    const until = performance.now() + LONGEST_HOLD_MS;
    this.holding = video;
    while (!signal.aborted && performance.now() < until) {
      this.gauge.note(video);
      if (this.playable.has(video) || this.isFilled(video) || this.keepsPace(video) || this.takesNoMore(video)) break;
      if (stoppedLoading(video)) {
        if (this.nudged.has(video)) break;
        this.nudge(video);
      }
      await waitMs(HOLD_CHECK_MS, signal);
    }
    if (this.holding === video) this.holding = null;
  }

  private openingOf(clip: string): HTMLVideoElement[] {
    return this.videosFrom(this.partsOf(clip).filter(({ part }) => part !== "exit").flatMap(({ files }) => files.slice(0, 1)));
  }

  private showsCut(clip: string): boolean {
    return this.sources.some((source) => source.clip === clip && source.cut !== null && source.files === source.cut);
  }

  private fillsBoth(clip: string): boolean {
    return !this.isCrowded && this.showsCut(clip);
  }

  private isAllCut(clip: string): boolean {
    const parts = this.sources.filter((source) => source.clip === clip);
    return parts.length > 0 && parts.every(({ files, cut, reel }) => files === cut || files === reel);
  }

  private bufferOf(video: HTMLVideoElement): PartBuffer {
    const whole = this.supplies.get(video)?.arrived ?? false;
    return { seconds: secondsAhead(video), duration: Number.isFinite(video.duration) ? video.duration : null, whole };
  }

  private msUntilFilled(clip: string): number | null {
    let longest: number | null = null;
    for (const video of this.openingOf(clip)) {
      if (!this.silences.has(video) || !this.fillsFirst(video)) continue;
      const rate = this.gauge.secondsPerSecond(video);
      if (!rate || !Number.isFinite(video.duration)) return null;
      longest = Math.max(longest ?? 0, ((video.duration - secondsAhead(video)) / rate) * 1000);
    }
    return longest;
  }

  private filledShare(clip: string): number | null {
    const videos = this.openingOf(clip).filter((video) => this.fillsFirst(video) && video.src !== "");
    if (videos.length === 0 || !videos.some(tellsBuffer) || !videos.every(({ duration }) => Number.isFinite(duration))) return null;
    return videos.reduce((sum, video) => sum + secondsAhead(video), 0) / videos.reduce((sum, { duration }) => sum + duration, 0);
  }

  private isOnShow(clip: string): boolean {
    return this.step?.clip === clip || (this.front !== null && this.frontClip === clip);
  }

  private fitSources(): void {
    let changed = false;
    for (const source of this.sources) {
      const next = this.cutWanted && source.cut ? (this.reelFilesOf(source) ?? source.cut) : source.wide;
      if (source.files === next || next.length === 0 || this.isOnShow(source.clip)) continue;
      const before = this.videosFrom(source.files);
      source.files = next;
      changed = true;
      for (const video of before) if (this.supplies.get(video)?.begun && !this.isOnStage(video)) this.putDown(video);
    }
    if (changed) this.loadNext();
  }

  private nudge(video: HTMLVideoElement): void {
    this.nudged.add(video);
    video.play().catch(() => {});
    video.pause();
  }

  private welcomeDirect(video: HTMLVideoElement): void {
    this.stopWatchingSilence(video);
    this.playable.add(video);
    this.readsDirectlyWell = true;
    this.noteSuccess(video);
    this.events.onArrived?.();
  }

  private mayStudy({ clip }: ClipStep): boolean {
    return clip !== TALK_CLIP && !this.isScripted(clip);
  }

  private standStill(): void {
    this.startup = null;
    this.stayAway();
    const { front } = this;
    if (!front) return;
    front.pause();
    front.style.opacity = "0";
    this.front = null;
    this.endedVideo = null;
    this.bridge?.release();
  }

  private supply(video: HTMLVideoElement, file: string, url: string): ClipSupply {
    return new ClipSupply(video, url, {
      signal: this.lifetime.signal,
      inTurn: (work) => void (this.downloads = this.downloads.then(work)),
      onRetrying: () => {
        if (!this.failingSince.has(video)) this.failingSince.set(video, this.comebacks);
        this.events.onRetrying?.();
      },
      onReloaded: (substitute) => {
        if (this.startup?.video === video) this.startup = null;
        if (substitute) this.events.onSubstituted?.(substitute);
        if (this.loadingWhole.has(video) || (this.keepsWholeFiles && this.wanted !== video)) this.watchSilence(video);
        if (this.wanted === video && this.step) void this.play(this.step, file);
      },
      onGaveUp: (failure, lostConnection) => (lostConnection && this.fetchesLater ? this.strand(video, failure) : this.fail(file, failure)),
    }, this.keepsWholeFiles ? { meter: this.meter, onSettled: () => this.wholeFileSettled(video), onSized: () => this.wholeFileSized(video) } : null);
  }

  private isHere(file: string): boolean {
    return (this.keepsWholeFiles && this.supplyOf(file)?.arrived) || this.isPlayable(file);
  }

  private isPlayable(file: string): boolean {
    const video = this.videos.get(file);
    return video !== undefined && this.playable.has(video);
  }

  private isStranded(file: string): boolean {
    const video = this.videos.get(file);
    return video !== undefined && this.stranded.has(video);
  }

  private choicesOf({ files }: ClipSource): string[] {
    if (!this.fetchesLater) return files;
    const here = files.filter((file) => this.isHere(file));
    if (here.length > 0) return here;
    const reachable = files.filter((file) => !this.isStranded(file));
    return reachable.length > 0 ? reachable : files;
  }

  private hasEveryPart(clip: string): boolean {
    if (this.streamsOnDemand) return this.isReady(clip);
    const sources = this.sources.filter((source) => source.clip === clip && source.files.length > 0);
    return sources.length > 0 && sources.every(({ files }) => files.some((file) => this.supplyOf(file)?.arrived || this.supplyOf(file)?.readsDirectly));
  }

  private supplyOf(file: string): Supply | undefined {
    const video = this.videos.get(file);
    return video && this.supplies.get(video);
  }

  private neededPartsOf(clip: string): HTMLVideoElement[] {
    const files = this.partsOf(clip).flatMap(({ files }) => files.find((file) => this.supplyOf(file)?.begun) ?? files.find((file) => !this.isStranded(file)) ?? files[0] ?? []);
    return this.videosFrom(files);
  }

  private partsOf(clip: string): ClipSource[] {
    return PART_ORDER.flatMap((part) => this.sources.filter((source) => source.clip === clip && source.part === part));
  }

  private videosFrom(files: Iterable<string>): HTMLVideoElement[] {
    return [...new Set(files)].flatMap((file) => this.videos.get(file) ?? []);
  }

  private wholeFileSettled(video: HTMLVideoElement): void {
    if (this.supplies.get(video)?.arrived) this.noteSuccess(video);
    this.pulseOf(video).aliveAt = performance.now();
    if (this.loadingWhole.delete(video)) this.loading--;
    this.markUsed(video);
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
    this.forgetStream(video);
    this.pulses.delete(video);
    this.usedAt.delete(video);
    video.style.opacity = "0";
  }

  private tidy(): void {
    if (!this.keepsWholeFiles) return;
    for (const [clip, { lines }] of this.manifest.clips) {
      if (!lines || this.expected.has(clip) || this.postponed.has(clip)) continue;
      for (const video of this.videosOf(clip)) if (this.supplies.get(video)?.begun && !this.isKept(video)) this.putDown(video);
    }
    this.loadNext();
  }

  private clearTheLine(): void {
    const urgent = new Set([...this.asked].filter(([, hurry]) => hurry).flatMap(([clip]) => this.videosOf(clip)));
    for (const video of [...this.loadingWhole]) {
      const waitsItsTurn = !this.isOnStage(video) && !this.basics.includes(video) && !this.isExpectedVideo(video) && !urgent.has(video) && !this.playable.has(video);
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

  private beginTogether(clip: string): void {
    if (this.loadingBasics || this.basics.some((video) => !this.hasBegun(video))) return;
    for (const video of this.neededPartsOf(clip)) if (!this.hasBegun(video)) this.beginIfRoom(video);
  }

  private get loadingBasics(): boolean {
    return this.basics.some((video) => this.loadingWhole.has(video));
  }

  private get basics(): HTMLVideoElement[] {
    return [REST_CLIP, TALK_CLIP].flatMap((clip) => this.videosOf(clip).filter((video) => !this.stranded.has(video)).slice(0, 1));
  }

  private begin(video: HTMLVideoElement): void {
    const supply = this.supplies.get(video)!;
    if (supply.begun) return;
    this.loading++;
    this.loadingWhole.add(video);
    if (this.streamsOnDemand) {
      this.watchSilence(video);
      return supply.start();
    }
    if (!supply.fetchesWhole) return supply.start();
    if (this.basics.includes(video) || this.isExpectedVideo(video) || this.isBasicVariant(video)) void supply.connect();
    else supply.start();
  }

  private beginIfRoom(video: HTMLVideoElement): boolean {
    if (!this.makeRoom(video, this.supplies.get(video)?.size ?? GUESSED_BYTES)) return false;
    this.begin(video);
    return true;
  }

  private get answersInApp(): boolean {
    const [supply] = this.supplies.values();
    return supply?.fetchesWhole === true && !WEB_SCHEMES.has(supply.origin?.scheme ?? "");
  }

  private beginFirstsTogether(): void {
    for (const video of this.basics) if (!this.hasBegun(video)) this.begin(video);
    for (const video of [...this.expected].flatMap((clip) => this.neededPartsOf(clip))) if (!this.hasBegun(video)) this.beginIfRoom(video);
  }

  private loadNextWhole(): void {
    if (this.answersInApp) this.beginFirstsTogether();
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
    if (this.step && this.isScripted(this.step.clip)) return false;
    const waiting = [...this.expected, ...this.asked.keys()].some((clip) => this.neededPartsOf(clip).some((video) => !this.hasBegun(video)));
    if (waiting) return false;
    const basicFiles = [TALK_CLIP, REST_CLIP].flatMap((clip) => this.partsOf(clip).flatMap(({ files }) => files));
    const touchFiles = AHEAD_CLIPS.flatMap((clip) => this.partsOf(clip).map(({ files }) => files[0]));
    const spent = [...this.manifest.clips].filter(([clip, { lines }]) => lines && !this.expected.has(clip)).flatMap(([clip]) => this.videosOf(clip));
    return this.videosFrom([...basicFiles, ...touchFiles, ...this.sources.flatMap(({ files }) => files)]).some((video) => !this.hasBegun(video) && !spent.includes(video) && this.beginIfRoom(video));
  }

  private hasBegun(video: HTMLVideoElement): boolean {
    return this.stranded.has(video) || (this.supplies.get(video)?.begun ?? true);
  }

  private get restMayStart(): boolean {
    const { files = [] } = this.partsOf(REST_CLIP)[0] ?? {};
    return files.length === 0 || files.some((file) => this.isPlayable(file)) || files.every((file) => this.isStranded(file));
  }

  private takeHurried(): HTMLVideoElement[] {
    const asked = [...this.asked].reverse().filter(([, hurry]) => hurry).map(([clip]) => clip);
    const clips = [...(this.hurried === null ? [] : [this.hurried]), ...asked];
    this.hurried = null;
    return clips.flatMap((clip) => this.neededPartsOf(clip));
  }

  private streamsInOrder(): HTMLVideoElement[] {
    const needed = [...this.expected, ...[...this.asked.keys()].reverse(), ...STREAMED_AHEAD_CLIPS].flatMap((clip) => this.neededPartsOf(clip));
    const otherTakes = [...this.shownClips].flatMap((clip) => this.videosOf(clip));
    return [...this.basics, ...needed, ...otherTakes];
  }

  private loadNextStream(): void {
    if (this.restMayStart) for (const video of this.takeHurried()) if (!this.hasBegun(video)) this.begin(video);
    while (this.loading < this.loadsAtOnce) {
      const next = this.streamsInOrder().find((video) => !this.hasBegun(video));
      if (!next) return;
      this.begin(next);
    }
  }

  private streamMoved(video: HTMLVideoElement): void {
    if (!this.supplies.get(video)?.begun) return;
    const arrives = !this.playable.has(video) && canStart(video);
    if (arrives) {
      this.playable.add(video);
      this.noteSuccess(video);
      for (const clip of [...this.asked.keys()]) if (this.isReady(clip)) this.asked.delete(clip);
    }
    if (hasWholeBuffer(video) || stoppedLoading(video)) this.settleStream(video);
    else if (this.silences.has(video)) this.watchSilence(video);
    if (!arrives) return;
    this.events.onArrived?.();
    this.loadNext();
  }

  private settleStream(video: HTMLVideoElement): void {
    this.stopWatchingSilence(video);
    if (this.loadingWhole.delete(video)) this.loading--;
    this.wakeIfNeeded(video);
    this.loadNext();
    if (this.study === null && this.step && this.front === this.wanted && this.front && this.mayStudy(this.step)) void this.studyWaysHome();
  }

  private wakeStopped(clip: string): void {
    for (const video of this.neededPartsOf(clip)) if (!this.loadingWhole.has(video)) this.wakeIfNeeded(video);
  }

  private wakeIfNeeded(video: HTMLVideoElement): void {
    const wanted = [...this.expected, ...this.asked.keys()].some((clip) => this.neededPartsOf(clip).includes(video));
    if (!wanted || this.playable.has(video) || !this.supplies.get(video)?.begun || !stoppedLoading(video)) return;
    this.watchSilence(video);
    void this.fillDirectly(video);
  }

  private watchSilence(video: HTMLVideoElement): void {
    if (!this.streamsOnDemand && !this.supplies.get(video)?.readsDirectly) return;
    window.clearTimeout(this.silences.get(video));
    this.silences.set(video, window.setTimeout(() => this.fellSilent(video), this.silenceLimitOf(video)));
  }

  private silenceLimitOf(video: HTMLVideoElement): number {
    if (!this.isHeldBack(video)) return SILENT_DOWNLOAD_MS;
    return this.fillsFirst(video) && tellsBuffer(video) && !stoppedLoading(video) ? FILL_SILENCE_MS : HELD_BACK_MS;
  }

  private isHeldBack(video: HTMLVideoElement): boolean {
    return this.keepsWholeFiles && (video.readyState > 0 || video.networkState === HTMLMediaElement.NETWORK_IDLE);
  }

  private stopWatchingSilence(video: HTMLVideoElement): void {
    window.clearTimeout(this.silences.get(video));
    this.silences.delete(video);
  }

  private fellSilent(video: HTMLVideoElement): void {
    if (document.hidden) return this.watchSilence(video);
    if (this.isHeldBack(video)) return this.welcomeDirect(video);
    if (this.playable.has(video)) return this.settleStream(video);
    this.stopWatchingSilence(video);
    this.trouble(video.dataset.file!, "timeout");
  }

  private forgetStream(video: HTMLVideoElement): void {
    this.stopWatchingSilence(video);
    this.playable.delete(video);
    this.nudged.delete(video);
    this.gauge.forget(video);
  }

  private noteSuccess(video: HTMLVideoElement): void {
    this.failingSince.delete(video);
    this.revivals.clear();
  }

  private watchConnection(): void {
    const { signal } = this.lifetime;
    const comeBack = () => {
      if (document.hidden) return;
      this.comebacks++;
      for (const video of this.silences.keys()) this.watchSilence(video);
      this.reviveStranded();
    };
    window.addEventListener("online", comeBack, { signal });
    document.addEventListener("visibilitychange", comeBack, { signal });
  }

  private reviveStranded(): void {
    window.clearTimeout(this.revivalTimer);
    if (document.hidden || navigator.onLine === false) return;
    this.setCutOffAside();
    const now = performance.now();
    const revived: HTMLVideoElement[] = [];
    let soonest = Infinity;
    for (const [video, strandedAt] of [...this.stranded]) {
      const tries = this.revivals.get(video) ?? 0;
      if (tries >= REVIVAL_GAPS_MS.length) continue;
      const wait = strandedAt + REVIVAL_GAPS_MS[tries] - now;
      if (wait > 0) {
        soonest = Math.min(soonest, wait);
        continue;
      }
      this.stranded.delete(video);
      this.revivals.set(video, tries + 1);
      revived.push(video);
    }
    if (soonest < Infinity) this.revivalTimer = window.setTimeout(() => this.reviveStranded(), soonest);
    if (revived.length === 0) return;
    this.events.onRevived?.();
    const { step, wanted } = this;
    if (step && wanted && revived.includes(wanted)) void this.play(step, wanted.dataset.file!);
    this.loadNext();
  }

  private setCutOffAside(): void {
    for (const [video, supply] of this.supplies) {
      if (!supply.isCutOff || this.readsDirectlyWell || this.isOnStage(video) || video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) continue;
      this.putDown(video);
      this.stranded.set(video, performance.now());
    }
  }

  private strand(video: HTMLVideoElement, failure: ReadFailure): void {
    const cameBackMeanwhile = (this.failingSince.get(video) ?? this.comebacks) < this.comebacks;
    this.failingSince.delete(video);
    this.stranded.set(video, performance.now());
    if (this.front === video) this.front = null;
    if (this.headingHome === video) {
      this.headingHome = null;
      this.bridge?.release();
    }
    const wasWanted = this.wanted === video;
    if (wasWanted) {
      this.turn++;
      this.playAttempt.abort();
    }
    this.putDown(video);
    const clips = new Set(this.sources.filter(({ files }) => files.includes(video.dataset.file!)).map(({ clip }) => clip));
    for (const clip of clips) if (this.isOutOfReach(clip)) this.events.onStranded?.(clip, failure);
    if (wasWanted && this.wanted === video && this.step) void this.show(this.step);
    if (cameBackMeanwhile) this.reviveStranded();
    this.loadNext();
  }

  private queueLoads(): void {
    if (this.fetchesLater) return this.loadNext();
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
    if (this.keepsWholeFiles) {
      this.loadNextWhole();
      return this.seatDirect();
    }
    if (this.streamsOnDemand) return this.loadNextStream();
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
    while (!this.streamsOnDemand && this.unstudied.length > 0 && [...this.videos.values()].some(({ readyState }) => readyState < HTMLMediaElement.HAVE_ENOUGH_DATA)) {
      await waitMs(LOADED_CHECK_MS, signal);
      if (signal.aborted) return;
    }
    const { fps, hitAreas } = this.manifest;
    const face = hitAreas.find(({ id }) => id === "face");
    for (let file = this.nextToStudy(); file !== undefined; file = this.nextToStudy()) {
      const video = this.videos.get(file);
      const way = video ? await this.findWay({ url: video.src, fps, face, signal }) : null;
      if (signal.aborted) {
        if (way) forgetWay(way);
        return;
      }
      this.unstudied.splice(this.unstudied.indexOf(file), 1);
      if (video && way) this.waysHome.set(video, way);
    }
    this.study = null;
  }

  private nextToStudy(): string | undefined {
    if (!this.streamsOnDemand) return this.unstudied[0];
    return this.loading > 0 ? undefined : this.unstudied.find((file) => !this.videos.has(file) || this.isPlayable(file));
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
    if (!pulse) this.pulses.set(video, (pulse = { aliveAt: performance.now(), drawnAt: null, pictureTime: null, revivals: 0, still: false, seenTime: 0, runningAt: -Infinity, soughtAt: -Infinity, steadySince: performance.now(), rescues: 0, told: null, kickedAt: -Infinity }));
    return pulse;
  }

  private followPictures(video: HTMLVideoElement): void {
    if (!tellsPictures(video)) return;
    const follow = () => {
      video.requestVideoFrameCallback((_now, picture) => {
        if (this.lifetime.signal.aborted) return;
        this.noteDrawn(video, picture?.mediaTime ?? null);
        follow();
      });
    };
    follow();
  }

  private noteDrawn(video: HTMLVideoElement, pictureTime: number | null): void {
    const now = performance.now();
    const pulse = this.pulseOf(video);
    if (now - (pulse.drawnAt ?? now) > QUIET_LIMIT_WHILE_SPEAKING_MS) pulse.steadySince = now;
    if (now - pulse.steadySince >= STEADY_MS) pulse.rescues = 0;
    Object.assign(pulse, { aliveAt: now, drawnAt: now, pictureTime, revivals: 0, still: false });
    this.toldPictures = true;
    if (video !== this.front) return;
    if (this.raisedUnseen?.video === video) {
      if (now - this.raisedUnseen.at > LATE_PICTURE_MS) this.tellsUnseenPictures = true;
      this.raisedUnseen = null;
      this.onFirstPicture?.();
    }
    this.meterOfShow?.picture(now);
  }

  private get awaitsGesture(): boolean {
    return this.gesture !== null && !this.gesture.signal.aborted;
  }

  private followVoice(): void {
    const { front } = this;
    const spoken = front && this.keepsWholeFiles ? this.spokenAt(front) : null;
    if (spoken !== null) this.pulseOf(front!).told = { seconds: spoken, at: performance.now() };
  }

  private measureTick(lateMs: number): void {
    const { front, meterOfShow } = this;
    if (!front || !meterOfShow?.running || meterOfShow.finished) return;
    if (this.isScripted(this.frontClip)) meterOfShow.noteSource(this.isHeld(front));
    meterOfShow.longestBlockMs = Math.max(meterOfShow.longestBlockMs, lateMs);
    if (this.toldPictures) meterOfShow.stillUntil(performance.now());
    const clockStopped = this.isScripted(this.frontClip) && !front.ended && front.currentTime === this.pulseOf(front).seenTime;
    if (clockStopped) meterOfShow.clockStoppedMs += PULSE_CHECK_MS + lateMs;
    const stall = this.stallOf(front, clockStopped);
    meterOfShow.noteStall(stall, PULSE_CHECK_MS + lateMs);
    this.writeStall(front, stall, meterOfShow.journal);
  }

  private writeStall(front: HTMLVideoElement, stall: Stall | null, journal: ShowJournal): void {
    if (!stall || !this.step) return journal.moved();
    const pulse = this.pulseOf(front);
    const movedAt = Math.max(this.shownAt, this.toldPictures ? (pulse.drawnAt ?? this.shownAt) : pulse.runningAt);
    const reel = this.reelOn(front);
    const from = reel?.supply.spanOf(this.step.part)?.from ?? 0;
    const { part } = this.step;
    journal.stalled({ part, seconds: Math.max(0, front.currentTime - from), starved: stall === "starved", attached: this.attached.length, paused: front.paused }, movedAt);
  }

  private noteMoment(video: HTMLVideoElement, moment: Moment): void {
    if (video === this.front && this.meterOfShow?.running) this.meterOfShow.journal.note(moment);
  }

  private notePause(video: HTMLVideoElement): void {
    if (this.kicking || video.ended || video !== this.wanted) return;
    this.noteMoment(video, "pause");
  }

  private stallOf(front: HTMLVideoElement, clockStopped: boolean): Stall | null {
    if (!this.isScripted(this.frontClip)) return null;
    const { wanted, awaitedPart } = this;
    this.awaitedPart = front.ended && wanted !== front && this.step?.clip === this.frontClip ? wanted : null;
    if (front.ended) {
      if (!this.awaitedPart || this.awaitedPart !== awaitedPart) return null;
      return this.awaitedPart === this.holding || this.lacksData(this.awaitedPart) ? "starved" : "choked";
    }
    const drawnAt = Math.max(this.pulseOf(front).drawnAt ?? this.shownAt, this.shownAt);
    const pictureStopped = this.toldPictures && performance.now() - drawnAt > QUIET_LIMIT_WHILE_SPEAKING_MS;
    if (!clockStopped && !pictureStopped) return null;
    return this.lacksData(front) ? "starved" : "choked";
  }

  private lacksData(video: HTMLVideoElement): boolean {
    if (video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) return true;
    return tellsBuffer(video) && secondsAhead(video) < BUFFER_SLACK_SECONDS && video.duration - video.currentTime > BUFFER_SLACK_SECONDS;
  }

  private welcomeFilled(): void {
    for (const video of [...this.silences.keys()]) if (this.fillsFirst(video) && tellsBuffer(video)) this.directMoved(video);
  }

  private watchPulse(): void {
    const dueAt = performance.now() + PULSE_CHECK_MS;
    this.pulseTimer = window.setTimeout(() => {
      this.watchPulse();
      if (document.hidden) {
        this.startup = null;
        for (const pulse of this.pulses.values()) pulse.aliveAt = performance.now();
        return;
      }
      this.measureTick(Math.max(0, performance.now() - dueAt));
      this.welcomeFilled();
      this.followVoice();
      this.callHome();
      const { awaitsGesture } = this;
      const starting = awaitsGesture ? null : this.watchStartup();
      if (awaitsGesture) this.startup = null;
      for (const video of new Set([this.front, this.wanted])) {
        if (!video || !video.src || video.ended || video === this.headingHome || video === starting || video === this.holding) continue;
        const pulse = this.pulseOf(video);
        this.followTime(video, pulse);
        const quietMs = performance.now() - pulse.aliveAt;
        const speaking = this.spokenAt(video) !== null;
        const quiet = quietMs > (speaking ? QUIET_LIMIT_WHILE_SPEAKING_MS : QUIET_LIMIT_MS);
        pulse.still ||= quiet;
        if (video === this.front) this.reportMoving(!pulse.still && !video.paused);
        if (!awaitsGesture) this.keepRunning(video, pulse);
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
    const now = performance.now();
    const isWhole = this.supplies.get(video)?.arrived ?? false;
    const starts = isWhole && video !== this.front;
    const runs = now - pulse.runningAt < QUIET_LIMIT_MS;
    const stopped = video.paused || now - pulse.runningAt >= QUIET_LIMIT_WHILE_SPEAKING_MS;
    const lastResort = quietMs > (starts ? RESTART_AFTER_MS : RECONNECT_AFTER_MS);
    const due = lastResort && !runs ? 4 : lastResort && isWhole ? 3 : quietMs > SEEK_AFTER_MS && !starts ? 2 : 1;
    const spoken = this.spokenAt(video);
    const at = spoken ?? video.currentTime;
    const behind = stopped && !this.reelOn(video) && at - video.currentTime > VOICE_LEAD_SECONDS;
    const mayCatchUp = spoken !== null && behind && now - pulse.soughtAt >= CATCH_UP_EVERY_MS;
    if (pulse.revivals >= due && !mayCatchUp) return;
    const newlyDue = due > pulse.revivals;
    pulse.revivals = Math.max(pulse.revivals, due);
    if (isWhole) {
      const reconnects = due === 4;
      if (reconnects) {
        this.supplies.get(video)?.reconnect();
        Object.assign(pulse, { aliveAt: now, revivals: 0 });
      }
      if (reconnects || (((newlyDue && due > 1) || behind) && this.maySeek(video, pulse))) this.seekTo(video, pulse, at);
    }
    this.playAgain(video);
  }

  private playAgain(video: HTMLVideoElement): void {
    this.noteMoment(video, "play");
    void video.play().catch((error) => {
      this.noteRefusal(error);
      const { step } = this;
      if (step && video === this.wanted && error instanceof DOMException && error.name === "NotAllowedError") this.recover(step, video.dataset.file!, error);
    });
  }

  private keepRunning(video: HTMLVideoElement, pulse: Pulse): void {
    if (video !== this.front || video !== this.wanted || video.dataset.cut === undefined || video.ended || video.seeking) return;
    const now = performance.now();
    const stoppedMs = now - Math.max(pulse.runningAt, this.shownAt);
    if (!video.paused && stoppedMs < REPLAY_AFTER_MS) return;
    const mayKick = !video.paused && stoppedMs >= KICK_AFTER_MS && now - pulse.kickedAt >= KICK_EVERY_MS && !this.lacksData(video);
    if (mayKick) {
      pulse.kickedAt = now;
      this.kick(video);
    }
    this.playAgain(video);
  }

  private kick(video: HTMLVideoElement): void {
    this.noteMoment(video, "kick");
    this.kicking = true;
    video.pause();
    window.setTimeout(() => (this.kicking = false));
  }

  private maySeek(video: HTMLVideoElement, { rescues }: Pulse): boolean {
    return !video.seeking && (video.paused || rescues < RESCUE_SEEKS);
  }

  private seekTo(video: HTMLVideoElement, pulse: Pulse, seconds: number): void {
    pulse.soughtAt = performance.now();
    if (!video.paused) pulse.rescues++;
    if (this.meterOfShow?.running && this.isScripted(this.frontClip)) this.meterOfShow.seeks++;
    this.noteMoment(video, "seek");
    video.currentTime = seconds;
    pulse.seenTime = video.currentTime;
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
    const reel = this.reelOn(video);
    if (reel && step.once) return this.awaitReelPart(reel, step);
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
    if (this.meterOfShow?.running && this.meterOfShow.clip === step.clip && this.nextPartOf(step).length === 0) this.meterOfShow.finished = true;
    this.events.onEnded(step);
  }

  private beginNextLap(step: ClipStep, video: HTMLVideoElement, msLeft: number): void {
    const source = this.sourceOf(step)!;
    const { rotation } = source;
    const file = rotation.next(this.choicesOf(source));
    if (this.videos.get(file) !== video) return void this.play(step, file);
    this.endingTimer = window.setTimeout(() => this.awaitEnding(step, video), msLeft + HANDOFF_MS);
  }

  private bringForward(step: ClipStep, video: HTMLVideoElement, leaving: HTMLVideoElement | null, cut: boolean, leavesOwnLines: boolean): void {
    this.front = video;
    this.shownAt = performance.now();
    this.headingHome = null;
    this.markUsed(video);
    if (leaving) this.leavers.add(leaving);
    video.style.zIndex = String(++this.depth);
    video.style.opacity = "";
    const savesPower = this.keepsWholeFiles && this.isScripted(step.clip);
    const restOthers = () => {
      this.onFirstPicture = null;
      if (this.front !== video) return;
      const unseen = this.toldPictures && this.raisedUnseen?.video === video && this.supplies.get(video)?.readsDirectly;
      if (unseen) return this.awaitFirstPicture(restOthers);
      const rewinds = !savesPower || this.nextPartOf(step).length === 0;
      this.leavers.clear();
      this.seatDirect();
      for (const other of this.videos.values()) this.restIfUnused(other, rewinds);
      if (savesPower) this.lightenStage(step);
      this.fitSources();
      this.tidy();
    };
    if (!leaving || cut) {
      this.bridge?.release();
      if (!leaving) return restOthers();
      const { signal } = this.lifetime;
      const settles = this.isAllCut(step.clip) && this.supplies.get(video)?.readsDirectly;
      return void nextFrame(video, signal).then(() => (settles ? waitMs(HANDOFF_SETTLE_MS, signal) : undefined)).then(restOthers);
    }
    const restsAtHome = savesPower && this.basics[0] === leaving;
    if (restsAtHome) {
      this.bridge?.release();
      leaving.pause();
    } else if (this.bridge?.carry(leaving, video, restOthers, leavesOwnLines)) return leaving.pause();
    void video.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS }).finished.then(restOthers, () => {});
  }

  private awaitFirstPicture(proceed: () => void): void {
    this.onFirstPicture = proceed;
    window.setTimeout(() => {
      if (this.onFirstPicture !== proceed) return;
      this.raisedUnseen = null;
      proceed();
    }, LONGEST_UNSEEN_MS);
  }

  private finishFades(): void {
    for (const video of this.videos.values()) for (const fade of video.getAnimations()) fade.finish();
  }

  private restIfUnused(video: HTMLVideoElement, rewinds = true): void {
    if (video === this.front || video === this.wanted) return;
    video.pause();
    if (rewinds && video.currentTime !== 0) video.currentTime = 0;
  }

  private isScripted(clip: string): boolean {
    return this.manifest.clips.get(clip)?.lines !== undefined;
  }

  private videosOf(clip: string): HTMLVideoElement[] {
    return this.videosFrom(this.sources.filter((source) => source.clip === clip).flatMap(({ files }) => files));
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
      if (video === asked || !video.paused || !(video.src || this.supplies.get(video)?.canUnlock)) continue;
      video.play().catch(() => {});
      video.pause();
    }
  }

  private trouble(file: string, code: string): void {
    const video = this.videos.get(file);
    if (!video) return;
    this.playable.delete(video);
    if (this.keepsWholeFiles) this.stopWatchingSilence(video);
    const makesRoom = !this.isCrowded && video.dataset.cut !== undefined && (this.supplies.get(video)?.readsDirectly ?? false);
    this.supplies.get(video)?.failed(code);
    if (!makesRoom) return;
    this.isCrowded = true;
    this.loadNext();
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
    for (const source of this.sources.filter(({ cut }) => cut?.includes(file))) {
      if (source.files === source.cut) source.files = source.wide;
      source.cut = null;
    }
    for (const source of this.sources.filter(({ wide }) => wide.includes(file))) {
      const shown = source.files === source.wide;
      source.wide = source.wide.filter((other) => other !== file);
      if (!shown) continue;
      source.files = source.wide;
      if (source.files.length === 0) this.events.onLost(source.clip, source.part, failure);
    }
    if (wasWanted && this.wanted === video && this.step && this.sourceOf(this.step)) void this.show(this.step);
    if (this.fetchesLater) this.loadNext();
  }

  private createReel(clip: string, urlOf: (file: string) => string, createVideo: (file: string) => HTMLVideoElement): Reel | null {
    const sources = this.partsOf(clip);
    if (!this.isScripted(clip) || sources.length < 2 || !sources.every(({ cut }) => cut?.length === 1)) return null;
    const file = `${clip}${REEL_SUFFIX}`;
    const video = createVideo(file);
    const pieces = PART_ORDER.flatMap((part) => sources.filter((source) => source.part === part)).map(({ part, cut }) => ({ part, file: cut![0], url: urlOf(cut![0]) }));
    const supply = new ReelSupply(video, pieces, {
      signal: this.lifetime.signal,
      meter: this.meter,
      onSized: () => this.wholeFileSized(video),
      onReady: () => this.wholeFileSettled(video),
      onLost: (loss) => this.loseReel(reel, loss),
    });
    const reel: Reel = { clip, file, video, supply, loss: null };
    this.reels.set(clip, reel);
    this.supplies.set(video, supply);
    this.videos.set(file, video);
    this.followPictures(video);
    const files = [file];
    for (const source of sources) {
      source.reel = files;
      if (this.cutWanted) source.files = files;
    }
    return reel;
  }

  private reelFilesOf({ clip, reel }: ClipSource): string[] | null {
    return this.reels.get(clip)?.loss === null ? reel : null;
  }

  private showsReel(clip: string): boolean {
    return this.sources.some(({ clip: known, files, reel }) => known === clip && reel !== null && files === reel);
  }

  private reelOn(video: HTMLVideoElement): Reel | null {
    for (const reel of this.reels.values()) if (reel.video === video) return reel;
    return null;
  }

  private runsInto({ video }: Reel): boolean {
    return this.front === video && this.endedVideo === video && this.step?.part !== PART_ORDER[0];
  }

  private fileFor(step: ClipStep, source: ClipSource): string {
    const reel = this.reels.get(step.clip);
    if (!reel || source.files !== source.reel || this.partsOf(step.clip)[0] === source || this.runsInto(reel)) return source.rotation.next(this.choicesOf(source));
    const [file] = source.cut!;
    const piece = reel.supply.fileOf(step.part);
    if (piece) this.supplyOf(file)?.adopt(piece);
    return file;
  }

  private clockOf({ video, supply }: Reel, { part }: ClipStep): ShownVideo {
    const { from, to } = supply.spanOf(part)!;
    const clock: ShownVideo = {
      get currentTime() {
        return video.currentTime - from;
      },
      get ended() {
        return video.ended || video.currentTime >= to;
      },
      get paused() {
        return video.paused;
      },
      duration: to - from,
      dataset: video.dataset,
    };
    this.reelPlaces.set(clock, { video, from });
    this.reelClock = { video, clock, from };
    return clock;
  }

  private spokenAt(video: HTMLVideoElement): number | null {
    const place = this.reelClock?.video === video ? this.reelClock : null;
    const spoken = this.events.voiceTime?.(place?.clock ?? video) ?? null;
    return spoken === null || !place ? spoken : spoken + place.from;
  }

  private runOn(step: ClipStep, video: HTMLVideoElement): void {
    const reel = this.reelOn(video)!;
    this.endedVideo = null;
    this.noteMoment(video, "part");
    this.awaitReelPart(reel, step);
    this.events.onShown(step, this.clockOf(reel, step));
  }

  private awaitReelPart(reel: Reel, step: ClipStep): void {
    const { video, supply } = reel;
    const { to } = supply.spanOf(step.part)!;
    if (this.nextPartOf(step).length === 0 && !video.ended) return this.awaitOwnLinesEnd(step, video);
    const check = () => {
      const msLeft = (to - video.currentTime) * 1000;
      if (video.ended || msLeft <= 0) this.end(step, video);
      else this.endingTimer = window.setTimeout(check, Math.max(SHORTEST_PART_CHECK_MS, msLeft));
    };
    this.endingTimer = window.setTimeout(check, video.ended ? 0 : Math.max(0, (to - video.currentTime) * 1000));
  }

  private get reelSecondsLeft(): number | null {
    const { front, wanted } = this;
    return front !== null && front === wanted && this.reelOn(front) ? front.duration - front.currentTime : null;
  }

  private get runsAlone(): boolean {
    return (this.reelSecondsLeft ?? 0) > REEL_HOME_LEAD_SECONDS;
  }

  private callHome(): void {
    const secondsLeft = this.reelSecondsLeft;
    if (secondsLeft === null || secondsLeft > REEL_HOME_LEAD_SECONDS) return;
    this.seatDirect();
    for (const basic of this.basics.slice(0, 1)) if (!basic.src) this.reattach(basic);
  }

  private watchReelStart(reel: Reel, turn: number): void {
    window.setTimeout(() => {
      if (turn === this.turn && this.front !== reel.video && !this.awaitsGesture && !document.hidden) this.loseReel(reel, "unplayable");
    }, REEL_START_LIMIT_MS);
  }

  private loseReel(reel: Reel, loss: ReelLoss): void {
    if (reel.loss !== null || this.lifetime.signal.aborted) return;
    reel.loss = loss;
    const { video, clip } = reel;
    const wasWanted = this.wanted === video;
    const pieces = this.front === video ? this.partsOf(clip).map(({ part, cut }) => ({ file: cut![0], bytes: reel.supply.fileOf(part) })) : [];
    if (this.front === video) this.front = null;
    if (wasWanted) {
      this.turn++;
      this.playAttempt.abort();
      window.clearTimeout(this.endingTimer);
    }
    this.putDown(video);
    for (const source of this.sources) if (source.clip === clip && source.files === source.reel) source.files = source.cut ?? source.wide;
    for (const { file, bytes } of pieces) if (bytes) this.supplyOf(file)?.adopt(bytes);
    this.events.onArrived?.();
    if (wasWanted && this.wanted === video && this.step) void this.show(this.step);
    this.loadNext();
  }

  private sourceOf({ clip, part }: ClipStep): ClipSource | undefined {
    return this.sources.find((source) => source.clip === clip && source.part === part && source.files.length > 0);
  }

  private discard(video: HTMLVideoElement): void {
    this.supplies.get(video)?.dispose();
    this.supplies.delete(video);
    this.leavers.delete(video);
    this.usedAt.delete(video);
    this.forgetStream(video);
    this.stranded.delete(video);
    if (this.loadingWhole.delete(video)) this.loading--;
    for (const fade of video.getAnimations()) fade.cancel();
    video.pause();
    video.remove();
    video.removeAttribute("src");
    video.load();
  }
}
