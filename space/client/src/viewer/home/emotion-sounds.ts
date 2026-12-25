// @ts-nocheck
import type { EffectHandle, PreparedEffect } from "../audio/reactor";
import type { ClipPart } from "./clip-scene";
import { restMs } from "./line-book";

export const EMOTION_FOLDER = "home-voice/emotion-v1/";
export const EMOTION_KINDS = ["laugh", "giggle", "surprise", "shy", "think", "content", "sigh", "hum"] as const;
export type EmotionKind = (typeof EMOTION_KINDS)[number];

export interface EmotionCue {
  part: "enter" | "clip" | "exit";
  at: number;
  sound: EmotionKind;
  file?: string;
}

export type EmotionPlacement = Readonly<Record<string, Readonly<Record<string, readonly EmotionCue[]>>>>;
export type EmotionIndex = Partial<Record<EmotionKind, string[]>>;
export type ReactionOrigin = "touch" | "ambient" | "self" | "reply";

export interface EmotionVideo {
  readonly currentTime: number;
  readonly paused: boolean;
  readonly dataset: { file?: string };
}

export interface EmotionShowing {
  scene: string;
  clip: string;
  part: ClipPart;
  wishId: number;
  origin: ReactionOrigin;
  speaks: boolean;
}

export interface EmotionHost {
  voiceOn(): boolean;
  unlocked(): boolean;
  speechBusy(): boolean;
  preloadScene(): string | null;
  prepare(url: string): Promise<PreparedEffect>;
  loadIndex(folderUrl: string): Promise<unknown>;
}

interface PendingSound {
  at: number;
  kind: EmotionKind;
  file: string;
  effect: PreparedEffect | null;
}

interface Reaction extends EmotionShowing {
  silent: boolean;
  video: EmotionVideo;
  seenTime: number;
  pending: PendingSound[];
}

interface Playing {
  handle: EffectHandle;
  endsAt: number;
}

const TICK_MS = 20;
const EARLY_SECONDS = 0.01;
const LATE_SECONDS = 0.25;
const WRAP_SECONDS = 0.2;
const PRELOAD_GAP_MS = 300;
export const EMOTION_FADE_SECONDS = 0.1;

const REST_BY_ORIGIN: Readonly<Record<ReactionOrigin, number>> = {
  touch: 0,
  ambient: restMs("pat"),
  self: restMs("chat"),
  reply: 0,
};

export async function fetchEmotionIndex(folderUrl: string): Promise<unknown> {
  const response = await fetch(new URL("index.json", folderUrl), { cache: "no-cache" });
  return response.ok ? response.json() : null;
}

export function parseEmotionIndex(value: unknown): EmotionIndex {
  const { version, sounds } = (value ?? {}) as { version?: unknown; sounds?: Record<string, unknown> };
  if (version !== 1 || typeof sounds !== "object" || sounds === null) return {};
  const index: EmotionIndex = {};
  for (const kind of EMOTION_KINDS) {
    const listed = sounds[kind];
    const pattern = new RegExp(`^${kind}-\\d+\\.wav$`);
    const names = Array.isArray(listed) ? listed.filter((name): name is string => typeof name === "string" && pattern.test(name)) : [];
    if (names.length > 0) index[kind] = names;
  }
  return index;
}

const isPlaced = (placement: EmotionPlacement): boolean =>
  Object.values(placement).some((clips) => Object.values(clips).some((cues) => cues.length > 0));

export class EmotionSounds {
  private index: EmotionIndex = {};
  private reaction: Reaction | null = null;
  private playing: Playing | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private preloadTimer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;
  private readonly unreadable = new Set<string>();
  private readonly effects = new Map<string, Promise<PreparedEffect | null>>();
  private readonly lastFiles = new Map<EmotionKind, string>();
  private readonly lastTimes = new Map<string, number>();

  constructor(
    private readonly placement: EmotionPlacement,
    private readonly host: EmotionHost,
    private readonly folderUrl: string,
    private readonly random: () => number = Math.random,
  ) {}

  async findSounds(): Promise<void> {
    if (!isPlaced(this.placement)) return;
    try {
      this.index = parseEmotionIndex(await this.host.loadIndex(this.folderUrl));
    } catch {
      this.index = {};
    }
    this.retryPreload();
  }

  retryPreload(): void {
    this.unreadable.clear();
    this.preload();
  }

  preload(): void {
    if (this.disposed) return;
    this.preloadTimer ??= setTimeout(() => void this.preloadNext(), PRELOAD_GAP_MS);
  }

  shown(showing: EmotionShowing, video: EmotionVideo): void {
    const previous = this.reaction;
    const sameClip = previous !== null && previous.scene === showing.scene && previous.clip === showing.clip;
    if (sameClip && previous.part === showing.part && previous.wishId === showing.wishId) {
      if (previous.video !== video) previous.pending = [];
      previous.video = video;
      return;
    }
    const carried = sameClip && previous.part !== showing.part && (showing.part === "exit" || previous.wishId === showing.wishId) ? previous : null;
    if (!sameClip) this.release();
    const origin = carried?.origin ?? showing.origin;
    const silent =
      showing.speaks ||
      this.host.speechBusy() ||
      !this.host.voiceOn() ||
      (carried ? carried.silent : origin === "reply" || this.isResting(showing.clip, origin));
    this.reaction = {
      ...showing,
      origin,
      silent,
      video,
      seenTime: video.currentTime,
      pending: silent ? [] : this.prepare(showing, video.dataset.file),
    };
    this.tick();
    this.preload();
  }

  stop(): void {
    clearTimeout(this.timer);
    clearTimeout(this.preloadTimer);
    this.preloadTimer = undefined;
    this.release();
    this.reaction = null;
  }

  dispose(): void {
    this.disposed = true;
    this.stop();
  }

  private async preloadNext(): Promise<void> {
    const turn = this.preloadTimer;
    const file = this.host.voiceOn() && this.host.unlocked() ? this.unread() : undefined;
    if (file && (await this.load(file)) === null) this.unreadable.add(file);
    if (this.preloadTimer !== turn) return;
    this.preloadTimer = undefined;
    if (file !== undefined) this.preload();
  }

  private unread(): string | null | undefined {
    const scene = this.host.preloadScene();
    if (scene === null) return null;
    const cues = Object.values(this.placement[scene] ?? {}).flat();
    const files = cues.flatMap(({ sound }) => this.index[sound] ?? []);
    return files.find((file) => !this.effects.has(file) && !this.unreadable.has(file));
  }

  private isResting(clip: string, origin: ReactionOrigin): boolean {
    return Date.now() - (this.lastTimes.get(clip) ?? -Infinity) < REST_BY_ORIGIN[origin];
  }

  private prepare({ scene, clip, part }: EmotionShowing, file: string | undefined): PendingSound[] {
    const placedPart = part === "main" ? "clip" : part;
    const cues = (this.placement[scene]?.[clip] ?? []).filter((cue) => cue.part === placedPart && (cue.file === undefined || cue.file === file));
    const taken = new Set<string>();
    return cues.flatMap((cue) => {
      const chosen = this.choose(cue.sound, taken);
      if (chosen === null) return [];
      taken.add(chosen);
      const pending: PendingSound = { at: cue.at, kind: cue.sound, file: chosen, effect: null };
      void this.load(chosen).then((effect) => (pending.effect = effect));
      return [pending];
    });
  }

  private choose(kind: EmotionKind, taken: ReadonlySet<string>): string | null {
    const names = this.index[kind] ?? [];
    const others = names.filter((name) => name !== this.lastFiles.get(kind) && !taken.has(name));
    const choices = others.length > 0 ? others : names;
    return choices.length > 0 ? choices[Math.floor(this.random() * choices.length)] : null;
  }

  private load(file: string): Promise<PreparedEffect | null> {
    let effect = this.effects.get(file);
    if (!effect) {
      effect = this.host.prepare(new URL(file, this.folderUrl).href).catch((error) => {
        console.warn(`감정 소리를 읽지 못했습니다: ${file}`, error);
        this.effects.delete(file);
        return null;
      });
      this.effects.set(file, effect);
    }
    return effect;
  }

  private tick(): void {
    clearTimeout(this.timer);
    const { reaction } = this;
    if (this.playing && performance.now() >= this.playing.endsAt) this.playing = null;
    if (!reaction) return;
    if ((this.playing || reaction.pending.length > 0) && (!this.host.voiceOn() || this.host.speechBusy())) {
      this.release();
      reaction.silent = true;
      reaction.pending = [];
    }
    this.advance(reaction);
    if (this.playing || reaction.pending.length > 0) this.timer = setTimeout(() => this.tick(), TICK_MS);
  }

  private advance(reaction: Reaction): void {
    const time = reaction.video.currentTime;
    if (time < reaction.seenTime - WRAP_SECONDS) reaction.pending = [];
    reaction.seenTime = time;
    if (reaction.video.paused) return;
    reaction.pending = reaction.pending.filter((sound) => {
      const elapsed = time - sound.at;
      if (elapsed < -EARLY_SECONDS) return true;
      if (elapsed > LATE_SECONDS) return false;
      if (!sound.effect) return true;
      this.play(reaction.clip, sound, sound.effect);
      return false;
    });
  }

  private play(clip: string, { kind, file }: PendingSound, effect: PreparedEffect): void {
    if (!this.host.unlocked()) return;
    this.release();
    this.playing = { handle: effect.play(), endsAt: performance.now() + effect.seconds * 1000 };
    this.lastFiles.set(kind, file);
    this.lastTimes.set(clip, Date.now());
  }

  private release(): void {
    this.playing?.handle.stop(EMOTION_FADE_SECONDS);
    this.playing = null;
  }
}
