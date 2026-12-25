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
}

const READY_LIMIT_MS = 2500;
const APPEAR_LIMIT_MS = 1500;
const POLL_MS = 100;

export class Welcome {
  private state: "idle" | "waiting" | "started" = "idle";
  private deadline: number | null = null;
  private voices: "unloaded" | "loading" | "loaded" | "failed" = "unloaded";
  private warmed = false;
  private attempt = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly host: WelcomeHost) {}

  get underway(): boolean {
    return this.state === "waiting" || (this.state === "started" && this.host.performing());
  }

  request(): void {
    if (this.underway) return;
    this.clearTimer();
    this.state = "waiting";
    this.deadline = null;
    this.voices = "unloaded";
    this.warmed = false;
    this.attempt++;
    this.poke();
  }

  poke(): void {
    if (this.state !== "waiting") return;
    this.clearTimer();
    const { host } = this;
    if (host.hidden()) return;
    if (!host.sceneReady()) return this.retry();
    if (host.busy()) {
      this.state = "idle";
      return;
    }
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
    if (late) return this.speakSitting(true);
    if (!this.warmed) {
      this.warmed = true;
      host.warmVideo();
    }
    this.retry();
  }

  reply(): void {
    if (this.state === "waiting") {
      this.clearTimer();
      this.state = "idle";
      return;
    }
    if (this.state === "started" && this.host.speechPending()) this.abandon();
  }

  interrupt(): void {
    if (this.state === "started" && this.host.clipShown()) this.abandon();
  }

  dispose(): void {
    this.clearTimer();
    this.state = "idle";
    this.attempt++;
  }

  private abandon(): void {
    this.clearTimer();
    this.host.silence();
    this.host.dropClip();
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

  private curtsy(): void {
    this.state = "started";
    this.host.playClip(WELCOME_CLIP);
    this.timer = setTimeout(() => {
      if (this.host.clipShown() || this.host.speechPending() || this.host.busy()) return;
      this.host.dropClip();
      this.host.speakSeated(true);
    }, APPEAR_LIMIT_MS);
  }

  private speakSitting(voiced: boolean): void {
    this.state = "started";
    this.host.speakSeated(voiced);
  }

  private retry(): void {
    this.timer = setTimeout(() => this.poke(), POLL_MS);
  }

  private clearTimer(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }
}
