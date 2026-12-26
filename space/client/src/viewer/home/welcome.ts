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
  talking?(): boolean;
  readyToTalk?(): boolean;
  greetedElsewhere?(): boolean;
  settled?(): void;
  begin?(): void;
  previewBlock?(): string | null;
}

export interface WelcomePatience {
  longestVideoWaitMs: number;
  appearLimitMs: number;
}

const READY_LIMIT_MS = 2500;
const PATIENCE: WelcomePatience = { longestVideoWaitMs: READY_LIMIT_MS, appearLimitMs: 1500 };
export const SMALL_DEVICE_PATIENCE: WelcomePatience = { longestVideoWaitMs: 15_000, appearLimitMs: 4000 };
const POLL_MS = 100;

export class Welcome {
  private state: "idle" | "waiting" | "started" = "idle";
  private deadline: number | null = null;
  private voices: "unloaded" | "loading" | "loaded" | "failed" = "unloaded";
  private warmed = false;
  private attempt = 0;
  private begun = 0;
  private previewing = false;
  private previewProblem: string | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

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

  appeared(): void {
    if (this.state === "started") this.clearTimer();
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
        ? "이미 인사 중입니다."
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
    this.deadline = null;
    this.voices = "unloaded";
    this.warmed = false;
    this.attempt++;
  }

  poke(): void {
    if (this.state !== "waiting") return;
    this.clearTimer();
    const { host } = this;
    if (host.hidden()) return;
    if (!this.previewing && host.greetedElsewhere?.()) return this.skip();
    if (this.previewing) {
      const problem = host.previewBlock?.();
      if (problem) return this.skip(problem);
    }
    if (!host.sceneReady()) return this.retry();
    if (host.busy()) return this.skip();
    if (host.talking?.()) return this.retry();
    if (host.voiceOn() && !host.unlocked()) {
      this.deadline = null;
      return;
    }
    this.deadline ??= Date.now() + READY_LIMIT_MS;
    const late = Date.now() >= this.deadline;
    if (host.voiceOn()) {
      this.load();
      if (this.voices === "failed" || (late && this.voices !== "loaded")) return this.speakSitting(false);
      if (this.voices !== "loaded") return this.retry();
    }
    if (!host.hasWelcomeClip()) {
      host.playClip(WELCOME_STANDIN_CLIP);
      return this.speakSitting(true);
    }
    if (host.videoReady()) return this.curtsy();
    if (late && !this.arrivesInTime(this.deadline) && this.maySit(this.deadline)) return this.speakSitting(true);
    if (!this.warmed) {
      this.warmed = true;
      host.warmVideo();
    }
    this.retry();
  }

  reply(): void {
    if (this.state === "waiting") {
      this.clearTimer();
      return this.skip("답변이 시작되어 인사를 멈췄습니다.");
    }
    if (this.state === "started" && (this.timer !== undefined || this.host.speechPending())) this.abandon();
  }

  interrupt(): void {
    if (this.state === "started" && this.host.clipShown()) this.abandon();
  }

  dispose(): void {
    this.clearTimer();
    this.state = "idle";
    this.attempt++;
  }

  private arrivesInTime(deadline: number): boolean {
    const msLeft = this.host.videoMsLeft?.() ?? null;
    return msLeft !== null && Date.now() + msLeft <= this.waitsUntil(deadline);
  }

  private maySit(deadline: number): boolean {
    return (this.host.readyToTalk?.() ?? true) || Date.now() >= this.waitsUntil(deadline);
  }

  private waitsUntil(deadline: number): number {
    return deadline - READY_LIMIT_MS + this.patience.longestVideoWaitMs;
  }

  private abandon(): void {
    this.clearTimer();
    this.host.silence();
    this.host.dropClip();
  }

  private skip(previewProblem?: string): void {
    this.state = "idle";
    if (this.previewing) this.previewProblem = previewProblem ?? null;
    else this.host.settled?.();
    this.host.forgoVideo?.();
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
    this.host.begin?.();
  }

  private curtsy(): void {
    this.start();
    if (!this.previewing) this.host.settled?.();
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.host.clipShown() || this.host.speechPending() || this.host.busy()) return;
      this.host.dropClip();
      this.host.speakSeated(true);
      this.host.forgoVideo?.();
    }, this.patience.appearLimitMs);
    this.host.playClip(WELCOME_CLIP);
  }

  private speakSitting(voiced: boolean): void {
    this.start();
    if (voiced && !this.previewing) this.host.settled?.();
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
