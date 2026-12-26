// @ts-nocheck
export const WELCOME_CLIP = "welcome";
export const WELCOME_STANDIN_CLIP = "wave";

export interface WelcomeHost {
  hidden(): boolean;
  busy(): boolean;
  sceneReady(): boolean;
  voiceOn(): boolean;
  unlocked(): boolean;
  hasWelcomeClip(): boolean;
  videoReady(): boolean;
  warmVideo(): void;
  loadVoices(): Promise<boolean>;
  performing(): boolean;
  speechPending(): boolean;
  clipShown(): boolean;
  playClip(clip: string): void;
  speakSeated(voiced: boolean): void;
  silence(): void;
  dropClip(): void;
  forgoVideo?(): void;
  videoMsLeft?(): number | null;
  videoComing?(): boolean;
  videoLost?(): boolean;
  videoShare?(): number | null;
  talking?(): boolean;
  readyToTalk?(): boolean;
  greetedElsewhere?(): boolean;
  settled?(): void;
  begin?(): void;
  awaitingReply?(): boolean;
  previewBlock?(): string | null;
  announce?(message: string | null): void;
  videoStarting?(): boolean;
  stillMs?(): number;
  sitDown?(): void;
}

export interface WelcomePatience {
  longestVideoWaitMs: number;
  longestVoiceWaitMs: number;
  silenceLimitMs: number;
  appearLimitMs: number;
  slowAppearLimitMs?: number;
  stillLimitMs?: number;
}

export interface GreetingEnd {
  seated: boolean;
  reason: string;
}

const READY_LIMIT_MS = 2500;
const PATIENCE: WelcomePatience = { longestVideoWaitMs: READY_LIMIT_MS, longestVoiceWaitMs: READY_LIMIT_MS, silenceLimitMs: 30_000, appearLimitMs: 1500 };
export const SMALL_DEVICE_PATIENCE: WelcomePatience = { longestVideoWaitMs: 90_000, longestVoiceWaitMs: 15_000, silenceLimitMs: 15_000, appearLimitMs: 4000, slowAppearLimitMs: 12_000, stillLimitMs: 5000 };
const SEATED_VOICE_WAIT_MS = 15_000;
const POLL_MS = 100;
const WATCH_MS = 250;

const REPLY_CAME = "답변이 시작되어 인사를 멈췄습니다.";
const VIDEO_STOPPED = "인사 영상을 받지 못했습니다. 통신 상태를 확인하고 다시 눌러 주세요.";
const VOICE_STOPPED = "인사 음성을 받지 못했습니다. 통신 상태를 확인하고 다시 눌러 주세요.";
const VIDEO_REFUSED = "인사 영상을 재생하지 못했습니다. 다시 눌러 주세요.";

interface Wait {
  since: number;
  aliveAt: number;
  hopelessSince: number | null;
}

export class Welcome {
  private state: "idle" | "waiting" | "started" = "idle";
  private currentWait: Wait | null = null;
  private voices: "unloaded" | "loading" | "loaded" | "failed" = "unloaded";
  private warmed = false;
  private attempt = 0;
  private begun = 0;
  private previewing = false;
  private previewProblem: string | null = null;
  private announced: string | null = null;
  private unrecorded = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private watching: ReturnType<typeof setTimeout> | undefined;
  private startedAt = -Infinity;
  private ending: GreetingEnd | null = null;

  constructor(
    private readonly host: WelcomeHost,
    private readonly patience: WelcomePatience = PATIENCE,
  ) {}

  get underway(): boolean {
    return this.state === "waiting" || (this.state === "started" && (this.timer !== undefined || this.host.performing()));
  }

  get awaited(): boolean {
    return this.state === "waiting";
  }

  get greetings(): number {
    return this.begun;
  }

  get previewIssue(): string | null {
    return this.previewProblem;
  }

  get lastStart(): number {
    return this.startedAt;
  }

  get lastEnd(): GreetingEnd | null {
    return this.ending;
  }

  appeared(): void {
    if (this.state !== "started") return;
    this.clearTimer();
    this.record();
    this.watchPicture();
  }

  request(): void {
    if (this.underway) return;
    this.wait(false);
    this.poke();
  }

  preview(activate: () => void): string | null {
    const problem = this.awaited && !this.previewing
      ? "입장 인사를 기다리는 중입니다."
      : this.underway
        ? this.awaited && this.warmed ? this.receiving() : "이미 인사 중입니다."
        : this.host.previewBlock?.() ?? null;
    this.previewProblem = problem;
    if (problem) return problem;
    this.wait(true);
    activate();
    this.poke();
    return null;
  }

  private wait(previewing: boolean): void {
    this.clearTimer();
    this.state = "waiting";
    this.previewing = previewing;
    this.currentWait = null;
    this.voices = "unloaded";
    this.warmed = false;
    this.announce(null);
    this.unrecorded = false;
    this.attempt++;
  }

  poke(): void {
    if (this.state !== "waiting") return;
    this.clearTimer();
    const { host } = this;
    if (host.hidden()) return this.pauseClock();
    if (!this.previewing && host.greetedElsewhere?.()) return this.leaveToOther();
    if (!host.sceneReady()) return this.retry();
    if (host.busy()) return this.skip(REPLY_CAME);
    this.warm();
    if (host.talking?.()) return this.retry();
    if (host.voiceOn() && !host.unlocked()) return this.pauseClock();
    const now = Date.now();
    const wait = (this.currentWait ??= { since: now, aliveAt: now, hopelessSince: null });
    const late = now - wait.since >= READY_LIMIT_MS;
    if (host.voiceOn()) this.load();
    if (this.voices === "failed") return this.previewing ? this.skip(VOICE_STOPPED) : this.speakSitting(false, "음성을 받지 못함");
    const voiced = !host.voiceOn() || this.voices === "loaded";
    if (!host.hasWelcomeClip()) return this.greetWithoutClip(voiced, late);
    if (host.videoReady()) return this.greetOnVideo(voiced, now - wait.since);
    this.follow(wait, now);
    if (this.previewing) return this.awaitPreview(wait, now);
    const voiceMayStillCome = !voiced && now - wait.since < SEATED_VOICE_WAIT_MS;
    if (late && !voiceMayStillCome && this.isPointless(wait, now) && this.maySit(wait, now)) return this.speakSitting(voiced, "영상이 늦게 옴");
    this.retry();
  }

  reply(): void {
    if (this.state === "waiting") {
      this.clearTimer();
      return this.skip(REPLY_CAME);
    }
    if (this.state === "started" && (this.timer !== undefined || this.host.speechPending())) this.abandon("답변 시작");
  }

  interrupt(): void {
    if (this.state === "started" && this.host.clipShown()) this.abandon("화면을 벗어남");
  }

  stop(reason: string): void {
    if (this.state === "waiting") {
      this.clearTimer();
      this.skip(reason);
    } else if (this.underway) this.abandon(reason);
  }

  dispose(): void {
    this.clearTimer();
    clearTimeout(this.watching);
    this.state = "idle";
    this.attempt++;
    this.announce(null);
  }

  private pauseClock(): void {
    this.currentWait = null;
  }

  private warm(): void {
    if (this.warmed || !this.host.hasWelcomeClip() || this.host.videoReady()) return;
    this.warmed = true;
    this.host.warmVideo();
  }

  private greetWithoutClip(voiced: boolean, late: boolean): void {
    if (!voiced) return late ? this.speakSitting(false, "인사 영상 없음") : this.retry();
    this.host.playClip(WELCOME_STANDIN_CLIP);
    this.speakSitting(true, "인사 영상 없음");
  }

  private greetOnVideo(voiced: boolean, waitedMs: number): void {
    if (this.isHeld()) return this.retry();
    if (voiced) return this.curtsy();
    if (waitedMs < (this.previewing ? this.patience.silenceLimitMs : this.patience.longestVoiceWaitMs)) return this.retry();
    if (this.previewing) this.skip(VOICE_STOPPED);
    else this.speakSitting(false, "음성이 늦게 옴");
  }

  private isHeld(): boolean {
    return this.previewing ? (this.host.previewBlock?.() ?? null) !== null : (this.host.awaitingReply?.() ?? false);
  }

  private awaitPreview(wait: Wait, now: number): void {
    if (this.hasStopped(wait, now)) return this.skip(VIDEO_STOPPED);
    this.announce(this.receiving());
    this.retry();
  }

  private receiving(): string {
    const share = this.host.videoShare?.() ?? null;
    return share === null ? "인사 영상을 받는 중입니다." : `인사 영상을 받는 중입니다. ${Math.floor(share * 100)}%`;
  }

  private follow(wait: Wait, now: number): void {
    const msLeft = this.host.videoMsLeft?.() ?? null;
    const basicsComeFirst = !this.readyToTalk && now < this.waitsUntil(wait);
    if (msLeft !== null || basicsComeFirst || this.host.videoComing?.()) wait.aliveAt = now;
    if (msLeft === null || now + msLeft <= this.waitsUntil(wait)) wait.hopelessSince = null;
    else wait.hopelessSince ??= now;
  }

  private hasStopped(wait: Wait, now: number): boolean {
    return (this.host.videoLost?.() ?? false) || now - wait.aliveAt >= this.patience.silenceLimitMs;
  }

  private isPointless(wait: Wait, now: number): boolean {
    const tooSlow = wait.hopelessSince !== null && now - wait.hopelessSince >= READY_LIMIT_MS;
    return tooSlow || now >= this.waitsUntil(wait) || this.hasStopped(wait, now);
  }

  private get readyToTalk(): boolean {
    return this.host.readyToTalk?.() ?? true;
  }

  private maySit(wait: Wait, now: number): boolean {
    return this.readyToTalk || now >= this.waitsUntil(wait);
  }

  private waitsUntil({ since }: Wait): number {
    return since + this.patience.longestVideoWaitMs;
  }

  private watchPicture(): void {
    clearTimeout(this.watching);
    const { stillLimitMs, slowAppearLimitMs = 0 } = this.patience;
    if (stillLimitMs === undefined) return;
    this.watching = setTimeout(() => {
      if (this.state !== "started" || !this.host.clipShown() || !this.host.speechPending()) return;
      const limit = this.host.videoStarting?.() ? Math.max(slowAppearLimitMs, stillLimitMs) : stillLimitMs;
      const still = this.host.stillMs?.() ?? 0;
      if (still < limit) return this.watchPicture();
      this.ending = { seated: true, reason: `영상이 ${(still / 1000).toFixed(1)}초 멈춤` };
      this.host.sitDown?.();
    }, WATCH_MS);
  }

  private abandon(reason: string): void {
    this.ending = { seated: false, reason };
    this.clearTimer();
    this.host.silence();
    this.host.dropClip();
  }

  private leaveToOther(): void {
    this.state = "idle";
    this.host.settled?.();
    this.host.forgoVideo?.();
  }

  private skip(previewProblem: string): void {
    this.state = "idle";
    if (this.previewing) {
      this.previewProblem = previewProblem;
      this.announce(previewProblem);
    }
    this.host.forgoVideo?.();
  }

  private announce(message: string | null): void {
    if (message === this.announced) return;
    this.announced = message;
    this.host.announce?.(message);
  }

  private record(): void {
    if (!this.unrecorded) return;
    this.unrecorded = false;
    this.host.settled?.();
  }

  private load(): void {
    if (this.voices !== "unloaded") return;
    this.voices = "loading";
    const { attempt } = this;
    const settle = (loaded: boolean) => {
      if (attempt !== this.attempt) return;
      this.voices = loaded ? "loaded" : "failed";
      this.poke();
    };
    void this.host.loadVoices().then(settle, () => settle(false));
  }

  private start(): void {
    this.state = "started";
    this.begun++;
    this.startedAt = performance.now();
    this.ending = null;
    if (this.previewing) this.previewProblem = null;
    this.unrecorded = !this.previewing;
    this.announce(null);
    this.host.begin?.();
  }

  private curtsy(): void {
    this.start();
    this.awaitAppearance(this.patience.appearLimitMs, this.patience.appearLimitMs);
    this.host.playClip(WELCOME_CLIP);
  }

  private awaitAppearance(delayMs: number, waitedMs: number): void {
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.host.clipShown() || this.host.speechPending() || this.host.busy()) return;
      if (!this.host.hidden() && waitedMs < (this.patience.slowAppearLimitMs ?? 0) && this.host.videoStarting?.()) {
        return this.awaitAppearance(WATCH_MS, waitedMs + WATCH_MS);
      }
      this.ending = { seated: !this.previewing, reason: "첫 화면이 나오지 않음" };
      this.host.dropClip();
      if (this.host.hidden()) return this.wait(this.previewing);
      if (this.previewing) return this.skip(VIDEO_REFUSED);
      if (this.host.greetedElsewhere?.()) return this.leaveToOther();
      this.record();
      this.host.speakSeated(true);
      this.host.forgoVideo?.();
    }, delayMs);
  }

  private speakSitting(voiced: boolean, reason: string): void {
    this.start();
    this.ending = { seated: true, reason };
    if (voiced) this.record();
    this.host.speakSeated(voiced);
    this.host.forgoVideo?.();
  }

  private retry(): void {
    this.timer = setTimeout(() => this.poke(), POLL_MS);
  }

  private clearTimer(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }
}
