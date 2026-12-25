// @ts-nocheck
import type { CueVoice } from "../cue/director";
import type { SharedSound, VoiceDesk } from "../cue/voice-turn";
import type { Schedule } from "./steady-timer";

const BEAT_INTERVAL_MS = 1000;
const START_LIMIT_MS = 5000;

export interface HomeSound extends SharedSound {
  measure(audioUrl: string): Promise<number>;
  status(): { unlocked: boolean };
}

export interface HomeVoiceEvents {
  onSpeaking(speaking: boolean): void;
  onFailed(error: unknown): void;
}

export class HomeVoice implements CueVoice {
  private turn = 0;
  private startTimer: ReturnType<typeof setTimeout> | undefined;
  private endMime = () => {};

  constructor(
    private readonly sound: HomeSound,
    private readonly desk: VoiceDesk,
    private readonly events: HomeVoiceEvents,
  ) {}

  keepTurn(schedule: Schedule): void {
    const beat = () => {
      this.claimTurn();
      schedule(beat, BEAT_INTERVAL_MS);
    };
    beat();
  }

  claimTurn(): void {
    if (this.sound.status().unlocked) void this.desk.ask("beat");
  }

  async speak(audioUrl: string, cueId: string): Promise<void> {
    const turn = this.nextTurn();
    this.events.onSpeaking(true);
    this.startTimer = setTimeout(() => this.events.onSpeaking(false), START_LIMIT_MS);
    const onStart = () => {
      if (turn !== this.turn) return;
      clearTimeout(this.startTimer);
      this.events.onSpeaking(true);
    };
    try {
      if (this.sound.status().unlocked) await this.speakAloud(turn, audioUrl, cueId, onStart);
      else await this.mime(turn, audioUrl, onStart);
    } catch (error) {
      if (turn === this.turn) this.events.onFailed(error);
      throw error;
    } finally {
      if (turn === this.turn) this.rest();
    }
  }

  stopSpeech(): void {
    this.nextTurn();
    this.sound.stopSpeech();
    this.rest();
  }

  private async speakAloud(turn: number, audioUrl: string, cueId: string, onStart: () => void): Promise<void> {
    const { audible } = await this.desk.ask("speak", cueId);
    if (turn !== this.turn) return;
    try {
      await this.sound.speak(audioUrl, { muted: !audible, onStart });
    } catch (error) {
      if (audible) void this.desk.ask("fail", cueId);
      throw error;
    }
  }

  private async mime(turn: number, audioUrl: string, onStart: () => void): Promise<void> {
    const seconds = await this.sound.measure(audioUrl);
    if (turn !== this.turn) return;
    this.sound.stopSpeech();
    onStart();
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, seconds * 1000);
      this.endMime = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  }

  private nextTurn(): number {
    clearTimeout(this.startTimer);
    this.endMime();
    return ++this.turn;
  }

  private rest(): void {
    clearTimeout(this.startTimer);
    this.events.onSpeaking(false);
  }
}
