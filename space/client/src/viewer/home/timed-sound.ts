// @ts-nocheck
import type { SpeechOptions } from "../audio/reactor";
import type { HomeSound } from "./home-voice";
import type { PartClock, PreparedVoice, VoiceHandle } from "./script-performance";

export type VoiceTimed = (audioUrl: string, seconds: number, startedAt: number) => void;

export class TimedSound implements HomeSound {
  constructor(
    private readonly sound: HomeSound,
    private readonly onTimed: VoiceTimed,
  ) {}

  speak(audioUrl: string, options: SpeechOptions = {}): Promise<void> {
    const length = this.sound.measure(audioUrl).catch(() => null);
    return this.sound.speak(audioUrl, {
      ...options,
      onStart: () => {
        const startedAt = performance.now();
        options.onStart?.();
        void length.then((seconds) => {
          if (seconds !== null) this.onTimed(audioUrl, seconds, startedAt);
        });
      },
    });
  }

  async measure(audioUrl: string): Promise<number> {
    const seconds = await this.sound.measure(audioUrl);
    this.onTimed(audioUrl, seconds, performance.now());
    return seconds;
  }

  stopSpeech(): void {
    this.sound.stopSpeech();
  }

  unmuteSpeech(): void {
    this.sound.unmuteSpeech();
  }

  status(): { unlocked: boolean } {
    return this.sound.status();
  }
}

const SKIPPED_START_SECONDS = 0.5;
const VOICE_END_MARGIN_SECONDS = 0.05;
const VOICE_END_HOLD_MS = 200;
const VOICE_END_READS = 4;

interface RunningVoice {
  handle: VoiceHandle;
  startsAt: number;
  seconds: number;
  over: { at: number; reads: number } | null;
}

interface ShownPart {
  video: PartClock;
  clock: PartClock;
  startsAt: number;
}

export class SpokenTimeline {
  private part: ShownPart | null = null;
  private voice: RunningVoice | null = null;
  private readonly begun = new Set<PreparedVoice>();

  constructor(private readonly pictureTime: (video: PartClock) => number = ({ currentTime }) => currentTime) {}

  show(video: PartClock, opening: boolean): PartClock {
    const before = this.part;
    if (!opening && before?.video === video) return before.clock;
    if (opening) {
      this.begun.clear();
      this.voice = null;
    }
    const lasted = before && Number.isFinite(before.video.duration) ? before.video.duration : 0;
    const startsAt = opening || !before ? 0 : before.startsAt + lasted;
    const clock = this.clockOf(video, startsAt);
    this.part = { video, clock, startsAt };
    return clock;
  }

  voiced(voice: PreparedVoice): PreparedVoice {
    return { seconds: voice.seconds, play: (delaySeconds, offsetSeconds) => this.play(voice, delaySeconds, offsetSeconds) };
  }

  voiceAt(video: PartClock): number | null {
    const spoken = this.voice?.over ? null : this.spokenTime();
    return spoken === null || this.part?.video !== video ? null : Math.max(0, spoken - this.part.startsAt);
  }

  private clockOf(video: PartClock, startsAt: number): PartClock {
    const spokenTime = () => this.spokenTime();
    const readTime = () => this.readTime();
    const pictureTime = () => this.pictureTime(video);
    return {
      get currentTime() {
        const spoken = readTime();
        return spoken === null ? pictureTime() : spoken - startsAt;
      },
      get duration() {
        return video.duration;
      },
      get ended() {
        return video.ended;
      },
      get paused() {
        return spokenTime() === null && video.paused;
      },
    };
  }

  private play(voice: PreparedVoice, delaySeconds: number, offsetSeconds: number): VoiceHandle {
    const now = this.part ? this.part.startsAt + this.part.clock.currentTime : 0;
    const fromStart = !this.begun.has(voice) && offsetSeconds < SKIPPED_START_SECONDS;
    this.begun.add(voice);
    const handle = voice.play(delaySeconds, fromStart ? 0 : offsetSeconds);
    const running: RunningVoice = { handle, startsAt: now - offsetSeconds + delaySeconds, seconds: voice.seconds, over: null };
    this.voice = running;
    return {
      position: () => handle.position(),
      stop: () => {
        if (this.voice === running) this.voice = null;
        handle.stop();
      },
    };
  }

  private spokenTime(): number | null {
    if (!this.voice) return null;
    const { handle, startsAt, seconds } = this.voice;
    const position = this.voice.over ? seconds : handle.position();
    if (position < seconds) return startsAt + position;
    this.voice.over ??= { at: performance.now(), reads: 0 };
    return startsAt + seconds + VOICE_END_MARGIN_SECONDS;
  }

  private readTime(): number | null {
    const spoken = this.spokenTime();
    const over = this.voice?.over;
    if (over && (this.pictureCaughtUp(spoken!) || (++over.reads > VOICE_END_READS && performance.now() - over.at > VOICE_END_HOLD_MS))) {
      this.voice = null;
      return null;
    }
    return spoken;
  }

  private pictureCaughtUp(spoken: number): boolean {
    return this.part !== null && this.part.startsAt + this.pictureTime(this.part.video) >= spoken;
  }
}
