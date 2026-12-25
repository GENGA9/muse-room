// @ts-nocheck
import type { SpeechOptions } from "../audio/reactor";
import type { CueVoice } from "./director";

const ANSWER_LIMIT_MS = 400;
const WAIT_INTERVAL_MS = 1000;

export type VoiceRole = "home" | "app";
export type VoiceAction = "beat" | "speak" | "fail" | "leave" | "wait";

export interface VoiceAnswer {
  audible: boolean;
  homeActive: boolean;
}

export interface VoiceDesk {
  ask(action: VoiceAction, cueId?: string): Promise<VoiceAnswer>;
}

export interface SharedSound {
  speak(audioUrl: string, options: SpeechOptions): Promise<void>;
  stopSpeech(): void;
  unmuteSpeech(): void;
}

const UNSHARED: VoiceAnswer = { audible: true, homeActive: false };

export class CueServerDesk implements VoiceDesk {
  private readonly client = crypto.randomUUID();

  constructor(
    private readonly url: string,
    private readonly role: VoiceRole,
  ) {}

  async ask(action: VoiceAction, cueId?: string): Promise<VoiceAnswer> {
    try {
      const response = await fetch(this.url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: this.message(action, cueId),
        signal: AbortSignal.timeout(ANSWER_LIMIT_MS),
      });
      return response.ok ? ((await response.json()) as VoiceAnswer) : UNSHARED;
    } catch {
      return UNSHARED;
    }
  }

  leave(): void {
    navigator.sendBeacon(this.url, this.message("leave"));
  }

  private message(action: VoiceAction, cueId?: string): string {
    return JSON.stringify({ client: this.client, role: this.role, action, cueId });
  }
}

export class AppVoice implements CueVoice {
  private turn = 0;
  private waitTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly sound: SharedSound,
    private readonly desk: VoiceDesk,
  ) {}

  async speak(audioUrl: string, cueId: string): Promise<void> {
    const turn = this.nextTurn();
    const { audible, homeActive } = await this.desk.ask("speak", cueId);
    if (turn !== this.turn) return;
    try {
      await this.sound.speak(audioUrl, {
        muted: !audible,
        onStart: () => {
          if (!audible && homeActive) this.waitForVoice(turn, cueId);
        },
      });
    } finally {
      if (turn === this.turn) clearTimeout(this.waitTimer);
    }
  }

  stopSpeech(): void {
    this.nextTurn();
    this.sound.stopSpeech();
  }

  private nextTurn(): number {
    clearTimeout(this.waitTimer);
    return ++this.turn;
  }

  private waitForVoice(turn: number, cueId: string): void {
    this.waitTimer = setTimeout(async () => {
      const { audible } = await this.desk.ask("wait", cueId);
      if (turn !== this.turn) return;
      if (audible) this.sound.unmuteSpeech();
      else this.waitForVoice(turn, cueId);
    }, WAIT_INTERVAL_MS);
  }
}
