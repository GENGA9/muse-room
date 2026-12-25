// @ts-nocheck
import type { ClipPart } from "./clip-scene";

export interface Sentence {
  ko: string;
  ja: string;
  seconds: number;
  pause: number;
}

export interface VoiceHandle {
  position(): number;
  stop(): void;
}

export interface PreparedVoice {
  seconds: number;
  play(delaySeconds: number, offsetSeconds: number): VoiceHandle;
}

export interface ScriptLine {
  sentence: Sentence;
  part: ClipPart;
  at: number;
  url: string;
  voice: PreparedVoice | null;
}

export interface PartClock {
  readonly currentTime: number;
  readonly duration: number;
  readonly ended: boolean;
  readonly paused: boolean;
}

export interface SpokenNow {
  startsInSeconds: number;
  done: Promise<void>;
}

export interface PerformanceHost {
  voiceOn(): boolean;
  subtitle(line: ScriptLine, spoken: SpokenNow | null): void;
  stuck(): void;
}

interface Progress {
  line: ScriptLine;
  start: number | null;
  announced: boolean;
  over: boolean;
  end(): void;
  done: Promise<void>;
  handle: VoiceHandle | null;
  driftingTicks: number;
  heardSeconds: number;
  plays: number;
}

const TICK_MS = 30;
const LOOKAHEAD_SECONDS = 0.1;
const DRIFT_SECONDS = 0.12;
const DRIFT_TICKS = 3;
const STALL_MS = 150;
const STUCK_MS = 1500;
const OPENING_SECONDS = 0.5;
const REPLAYABLE_TAIL_SECONDS = 0.25;
const PLAY_LIMIT = 4;

function track(line: ScriptLine): Progress {
  let end = () => {};
  const done = new Promise<void>((resolve) => (end = resolve));
  return { line, start: null, announced: false, over: false, end, done, handle: null, driftingTicks: 0, heardSeconds: 0, plays: 0 };
}

export class ScriptPerformance {
  private readonly progress: Progress[];
  private video: PartClock | null = null;
  private secondsBeforePart = 0;
  private seatedOrigin: number | null = null;
  private seenTime = 0;
  private movedAt = 0;
  private reportedStuck = false;
  private stopped = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    lines: readonly ScriptLine[],
    private readonly host: PerformanceHost,
  ) {
    this.progress = lines.map(track);
  }

  get speechPending(): boolean {
    return !this.stopped && this.progress.some(({ over }) => !over);
  }

  showPart(part: ClipPart, video: PartClock): void {
    if (this.stopped || this.seatedOrigin !== null || video === this.video) return;
    if (this.video && Number.isFinite(this.video.duration)) this.secondsBeforePart += this.video.duration;
    this.video = video;
    this.seenTime = video.currentTime;
    this.movedAt = performance.now();
    this.reportedStuck = false;
    for (const entry of this.progress) {
      if (entry.line.part === part && entry.start === null) entry.start = this.secondsBeforePart + entry.line.at;
    }
    this.tick();
  }

  speakSeated(): void {
    if (this.stopped || this.seatedOrigin !== null) return;
    const now = this.video ? this.time() : 0;
    this.video = null;
    this.seatedOrigin = performance.now() - now * 1000;
    let next = now;
    for (const entry of this.progress) {
      entry.start ??= next;
      next = Math.max(now, entry.start + entry.line.sentence.seconds + entry.line.sentence.pause);
    }
    this.tick();
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    clearTimeout(this.timer);
    for (const entry of this.progress) {
      this.hush(entry);
      entry.end();
    }
  }

  private time(): number {
    if (this.seatedOrigin !== null) return (performance.now() - this.seatedOrigin) / 1000;
    return this.secondsBeforePart + (this.video?.currentTime ?? 0);
  }

  private tick(): void {
    clearTimeout(this.timer);
    if (this.stopped) return;
    const stalled = this.watchVideo();
    if (this.stopped) return;
    const time = this.time();
    for (const entry of this.progress) this.advance(entry, time, stalled);
    if (this.speechPending) this.timer = setTimeout(() => this.tick(), TICK_MS);
  }

  private watchVideo(): boolean {
    const { video } = this;
    if (!video) return false;
    const now = performance.now();
    if (video.currentTime !== this.seenTime) {
      this.seenTime = video.currentTime;
      this.movedAt = now;
    }
    const still = now - this.movedAt;
    if (still >= STUCK_MS && !this.reportedStuck && this.speechPending) {
      this.reportedStuck = true;
      this.host.stuck();
    }
    return !video.ended && (video.paused || still >= STALL_MS);
  }

  private advance(entry: Progress, time: number, stalled: boolean): void {
    if (entry.over || entry.start === null) return;
    const { line } = entry;
    const elapsed = time - entry.start;
    if (!entry.announced) {
      if (elapsed < -LOOKAHEAD_SECONDS) return;
      entry.announced = true;
      const spoken = this.host.voiceOn() && line.voice ? { startsInSeconds: Math.max(0, -elapsed), done: entry.done } : null;
      this.host.subtitle(line, spoken);
    }
    if (elapsed >= (line.voice?.seconds ?? line.sentence.seconds)) {
      entry.over = true;
      entry.handle = null;
      entry.end();
      return;
    }
    if (!line.voice) return;
    if (!this.host.voiceOn() || stalled) return this.hush(entry);
    const mayRestart = entry.plays < PLAY_LIMIT;
    if (entry.handle && mayRestart && this.hasDrifted(entry, elapsed)) this.hush(entry);
    if (!entry.handle && mayRestart) this.utter(entry, line.voice);
  }

  private utter(entry: Progress, voice: PreparedVoice): void {
    const time = this.time();
    const elapsed = time - entry.start!;
    const heard = entry.heardSeconds;
    const resumeFloor = Math.max(Math.min(heard, OPENING_SECONDS), heard - REPLAYABLE_TAIL_SECONDS);
    const offset = Math.max(resumeFloor, elapsed, 0);
    if (heard >= voice.seconds || offset >= voice.seconds) return;
    const delay = heard > 0 ? 0 : Math.max(0, -elapsed);
    if (heard > 0 && offset > elapsed) entry.start = time - offset;
    entry.plays++;
    entry.handle = voice.play(delay, offset);
  }

  private hasDrifted(entry: Progress, elapsed: number): boolean {
    if (!this.video || this.video.ended) return false;
    const drifting = Math.abs(entry.handle!.position() - elapsed) > DRIFT_SECONDS;
    entry.driftingTicks = drifting ? entry.driftingTicks + 1 : 0;
    return entry.driftingTicks >= DRIFT_TICKS;
  }

  private hush(entry: Progress): void {
    if (entry.handle) {
      entry.heardSeconds = Math.max(entry.heardSeconds, entry.handle.position());
      entry.handle.stop();
    }
    entry.handle = null;
    entry.driftingTicks = 0;
  }
}
