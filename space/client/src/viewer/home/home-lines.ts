// @ts-nocheck
import type { HomeSpokenLine } from "./dialogue-flow";
import type { LineBook, LineGroup } from "./line-book";

export const VOICE_FOLDER = "home-voice/v1/";

const SHOWN_SECONDS = 4;

async function defaultVoiceIndex(folderUrl: string): Promise<string[]> {
  const response = await fetch(new URL("index.json", folderUrl), { cache: "no-cache" });
  const names: unknown = response.ok ? await response.json() : [];
  return Array.isArray(names) ? names.filter((name): name is string => typeof name === "string") : [];
}

export interface LineSound {
  speak(audioUrl: string): Promise<void>;
  stopSpeech(): void;
  status(): { unlocked: boolean };
}

export interface LineBubble {
  readonly speaking: boolean;
  hear(line: HomeSpokenLine, ageSeconds: number, voice: Promise<unknown> | null): void;
}

export class HomeLines {
  private voiceOn = true;
  private voiced: ReadonlySet<string> = new Set();
  private turn = 0;
  private playing = false;
  private ownsBubble = false;

  constructor(
    private readonly book: LineBook,
    private readonly bubble: LineBubble,
    private readonly sound: LineSound,
    private readonly folderUrl: string,
    private readonly loadIndex: (folderUrl: string) => Promise<string[]> = defaultVoiceIndex,
  ) {}

  get voicing(): boolean {
    return this.playing;
  }

  setVoice(on: boolean): void {
    this.voiceOn = on;
    if (!on) this.silence();
  }

  async findVoices(): Promise<void> {
    try {
      const names = await this.loadIndex(this.folderUrl);
      this.voiced = new Set(names);
    } catch {
      this.voiced = new Set();
    }
  }

  say(group: LineGroup): Promise<void> | null {
    if (this.bubble.speaking && !this.ownsBubble) return null;
    const line = this.book.next(group);
    if (!line) return null;
    this.silence();
    const file = `${line.id}.wav`;
    const voice = this.play(file);
    this.ownsBubble = true;
    this.bubble.hear({ text: line.ko, holdSec: SHOWN_SECONDS, audio: this.urlOf(file) }, 0, voice);
    return voice;
  }

  giveWay(): void {
    this.ownsBubble = false;
    this.silence();
  }

  private silence(): void {
    this.turn++;
    if (!this.playing) return;
    this.playing = false;
    this.sound.stopSpeech();
  }

  private urlOf(file: string): string {
    return new URL(file, this.folderUrl).href;
  }

  private play(file: string): Promise<void> | null {
    if (!this.voiceOn || !this.voiced.has(file) || !this.sound.status().unlocked) return null;
    const { turn } = this;
    this.playing = true;
    return this.sound
      .speak(this.urlOf(file))
      .catch(() => {})
      .finally(() => {
        if (turn === this.turn) this.playing = false;
      });
  }
}
