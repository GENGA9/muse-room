// @ts-nocheck
import type { Clip, ClipLine } from "./clip-manifest";
import type { ClipPart } from "./clip-scene";
import dialogues from "./home-dialogues.json";
import type { FileAddress } from "./scene-choice";
import { type PartClock, type PreparedVoice, type ScriptLine, ScriptPerformance, type Sentence, type SpokenNow } from "./script-performance";

export interface ScriptSource {
  clips: ReadonlyMap<string, Clip>;
  address: FileAddress;
}

export interface ScriptedClipsHost {
  voiceOn(): boolean;
  unlocked(): boolean;
  prepare(url: string): Promise<PreparedVoice>;
  subtitle(line: ScriptLine, spoken: SpokenNow | null): void;
  stuck(clip: string): void;
}

interface Run {
  clip: string;
  seated: boolean;
  performance: ScriptPerformance;
}

const SENTENCES: Readonly<Record<string, readonly Sentence[]>> = dialogues;

export class ScriptedClips {
  private scene: ScriptSource | null = null;
  private standby: ScriptSource | null = null;
  private readonly voices = new Map<string, PreparedVoice>();
  private readonly loading = new Map<string, Promise<PreparedVoice>>();
  private readonly lastIds = new Map<string, string>();
  private run: Run | null = null;

  constructor(
    private readonly host: ScriptedClipsHost,
    private readonly random: () => number = Math.random,
  ) {}

  use(scene: ScriptSource | null, standby: ScriptSource | null): void {
    this.scene = scene;
    this.standby = standby;
  }

  has(clip: string): boolean {
    return this.variants(this.scene, clip).length > 0;
  }

  hasVoices(clip: string): boolean {
    return this.urls(clip).length > 0;
  }

  maySpeak(clip: string): boolean {
    if (!this.has(clip) || !this.host.voiceOn()) return true;
    return this.host.unlocked() && this.urls(clip).every((url) => this.voices.has(url));
  }

  async loadVoices(clip: string): Promise<boolean> {
    try {
      await Promise.all(this.urls(clip).map((url) => this.load(url)));
      return true;
    } catch (error) {
      console.warn(`voices of ${clip}`, error);
      return false;
    }
  }

  get speechPending(): boolean {
    return this.run?.performance.speechPending ?? false;
  }

  onVideo(clip: string): boolean {
    return this.run?.clip === clip && !this.run.seated;
  }

  shown(clip: string, part: ClipPart, video: PartClock): void {
    if (!this.has(clip)) {
      if (this.run && !this.run.seated) this.stop();
      return;
    }
    if (this.run?.clip !== clip || this.run.seated) {
      if (part === "exit") return;
      this.start(clip, true);
    }
    this.run!.performance.showPart(part, video);
  }

  speakSeated(clip: string, voiced: boolean): void {
    if (this.run?.clip !== clip) this.start(clip, voiced);
    const run = this.run!;
    run.seated = true;
    run.performance.speakSeated();
  }

  videoLost(): void {
    if (this.run && !this.run.seated) this.stop();
  }

  get scriptedClipNames(): string[] {
    return [...(this.scene?.clips.keys() ?? [])].filter((clip) => this.has(clip));
  }

  stop(): void {
    this.run?.performance.stop();
    this.run = null;
  }

  private start(clip: string, voiced: boolean): void {
    this.stop();
    const performance = new ScriptPerformance(this.script(clip, voiced), {
      voiceOn: () => this.host.voiceOn(),
      subtitle: (line, spoken) => this.host.subtitle(line, spoken),
      stuck: () => this.host.stuck(clip),
    });
    this.run = { clip, seated: false, performance };
  }

  private script(clip: string, voiced: boolean): ScriptLine[] {
    const source = [this.scene, this.standby].find((candidate) => this.variants(candidate, clip).length > 0);
    if (!source) {
      return (SENTENCES[clip] ?? []).map((sentence) => ({ sentence, part: "main", at: 0, url: "", voice: null }));
    }
    const line = this.choose(clip, this.variants(source, clip));
    return line.cues.map(({ part, at, voice }, index) => {
      const url = source.address(voice);
      return { sentence: SENTENCES[line.id][index], part, at, url, voice: voiced ? (this.voices.get(url) ?? null) : null };
    });
  }

  private variants(source: ScriptSource | null, clip: string): ClipLine[] {
    const lines = source?.clips.get(clip)?.lines ?? [];
    return lines.filter(({ id, cues }) => SENTENCES[id]?.length === cues.length);
  }

  private choose(clip: string, variants: ClipLine[]): ClipLine {
    const others = variants.filter(({ id }) => id !== this.lastIds.get(clip));
    const choices = others.length > 0 ? others : variants;
    const line = choices[Math.floor(this.random() * choices.length)];
    this.lastIds.set(clip, line.id);
    return line;
  }

  private urls(clip: string): string[] {
    const source = [this.scene, this.standby].find((candidate) => this.variants(candidate, clip).length > 0);
    if (!source) return [];
    return this.variants(source, clip).flatMap(({ cues }) => cues.map(({ voice }) => source.address(voice)));
  }

  private async load(url: string): Promise<PreparedVoice> {
    const loaded = this.voices.get(url);
    if (loaded) return loaded;
    let pending = this.loading.get(url);
    if (!pending) {
      pending = this.host.prepare(url).then((voice) => {
        this.voices.set(url, voice);
        return voice;
      });
      this.loading.set(url, pending);
      void pending.finally(() => this.loading.delete(url)).catch(() => {});
    }
    return pending;
  }
}
