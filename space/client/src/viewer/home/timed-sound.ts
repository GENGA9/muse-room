// @ts-nocheck
import type { SpeechOptions } from "../audio/reactor";
import type { HomeSound } from "./home-voice";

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
