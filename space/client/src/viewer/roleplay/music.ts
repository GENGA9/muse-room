// @ts-nocheck
import { roomAudio, type RoomAudio } from "../audio";
import type { MusicTrack } from "./art";
import { getMusicSettings, onMusicSettingsChange } from "./music-settings";

export const CROSSFADE_SECONDS = 1.5;
export const START_FADE_SECONDS = 0.6;
export const DUCK_LEVEL = 0.3;
export const MAX_DECODED_TRACKS = 2;
export const DUCK_ATTACK_SECONDS = 0.1;
export const DUCK_RELEASE_DELAY_SECONDS = 0.6;
export const DUCK_RELEASE_SECONDS = 0.35;
const VOLUME_SMOOTHING_SECONDS = 0.05;

export type MusicLoader = (url: string, signal: AbortSignal) => Promise<ArrayBuffer>;

export interface MusicPlayerOptions {
  audio?: () => RoomAudio | null;
  load?: MusicLoader;
}

export interface MusicPlayer {
  update(scene: MusicTrack | null, active: boolean): void;
  dispose(): void;
}

interface Ramp {
  from: number;
  to: number;
  startsAt: number;
  endsAt: number;
}

interface Voice {
  url: string;
  source: AudioBufferSourceNode;
  fade: GainNode;
  loopStart: number;
  loopEnd: number;
  startedAt: number;
  offset: number;
  ramp: Ramp;
}

interface Chain {
  context: AudioContext;
  volume: GainNode;
  duck: GainNode;
  level: number;
  ducked: boolean;
}

function decodeDataUrl(url: string): ArrayBuffer {
  const binary = atob(url.slice(url.indexOf(",") + 1));
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return buffer;
}

export async function loadMusicBytes(url: string, signal: AbortSignal): Promise<ArrayBuffer> {
  if (url.startsWith("data:")) return decodeDataUrl(url);
  const options: RequestInit & { priority: "low" } = { signal, priority: "low" };
  const response = await fetch(url, options);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.arrayBuffer();
}

function positionAt(voice: Voice, now: number): number {
  const played = voice.offset + Math.max(0, now - voice.startedAt);
  if (played < voice.loopEnd) return played;
  return voice.loopStart + ((played - voice.loopStart) % (voice.loopEnd - voice.loopStart));
}

function levelAt({ from, to, startsAt, endsAt }: Ramp, now: number): number {
  if (now >= endsAt) return to;
  if (now <= startsAt) return from;
  return from + ((to - from) * (now - startsAt)) / (endsAt - startsAt);
}

export function createMusicPlayer({ audio = roomAudio, load = loadMusicBytes }: MusicPlayerOptions = {}): MusicPlayer {
  const decoded = new Map<string, AudioBuffer>();
  const voices = new Set<Voice>();
  let chain: Chain | null = null;
  let current: Voice | null = null;
  let scene: MusicTrack | null = null;
  let active = false;
  let away = false;
  let disposed = false;
  let loading: { url: string; abort: AbortController } | null = null;
  let failedUrl: string | null = null;
  let resume: { url: string; offset: number } | null = null;
  let room: RoomAudio | null = null;
  let stopHearingRoom: (() => void) | null = null;
  let watched: AudioContext | null = null;

  function releaseChain(): void {
    chain?.duck.disconnect();
    chain?.volume.disconnect();
    chain = null;
  }

  function release(voice: Voice): void {
    voice.source.onended = null;
    voice.source.disconnect();
    voice.fade.disconnect();
    voices.delete(voice);
    if (current === voice) current = null;
  }

  function drop(voice: Voice): void {
    voice.source.stop();
    release(voice);
  }

  function halt(): void {
    loading?.abort.abort();
    failedUrl = null;
    if (current && chain) resume = { url: current.url, offset: positionAt(current, chain.context.currentTime) };
    for (const voice of [...voices]) drop(voice);
    releaseChain();
  }

  function fadeOut(voice: Voice, now: number): void {
    const from = levelAt(voice.ramp, now);
    voice.ramp = { from, to: 0, startsAt: now, endsAt: now + CROSSFADE_SECONDS };
    voice.fade.gain.cancelScheduledValues(0);
    voice.fade.gain.setValueAtTime(from, now);
    voice.fade.gain.linearRampToValueAtTime(0, now + CROSSFADE_SECONDS);
    voice.source.stop(now + CROSSFADE_SECONDS);
    if (current === voice) current = null;
  }

  function levelFor(audioRoom: RoomAudio): number {
    return getMusicSettings().volume * audioRoom.volume();
  }

  function chainFor(context: AudioContext, audioRoom: RoomAudio): Chain {
    if (chain?.context === context) return chain;
    releaseChain();
    const volume = context.createGain();
    const duck = context.createGain();
    const level = levelFor(audioRoom);
    const ducked = audioRoom.speaking();
    volume.gain.setValueAtTime(level, context.currentTime);
    duck.gain.setValueAtTime(ducked ? DUCK_LEVEL : 1, context.currentTime);
    duck.connect(volume);
    volume.connect(context.destination);
    chain = { context, volume, duck, level, ducked };
    return chain;
  }

  function applyLevels(audioRoom: RoomAudio): void {
    if (!chain) return;
    const now = chain.context.currentTime;
    const level = levelFor(audioRoom);
    if (level !== chain.level) {
      chain.level = level;
      chain.volume.gain.cancelScheduledValues(now);
      chain.volume.gain.setTargetAtTime(level, now, VOLUME_SMOOTHING_SECONDS);
    }
    const ducked = audioRoom.speaking();
    if (ducked === chain.ducked) return;
    chain.ducked = ducked;
    chain.duck.gain.cancelScheduledValues(now);
    if (ducked) chain.duck.gain.setTargetAtTime(DUCK_LEVEL, now, DUCK_ATTACK_SECONDS);
    else chain.duck.gain.setTargetAtTime(1, now + DUCK_RELEASE_DELAY_SECONDS, DUCK_RELEASE_SECONDS);
  }

  function start(context: AudioContext, audioRoom: RoomAudio, track: MusicTrack, buffer: AudioBuffer): void {
    const target = chainFor(context, audioRoom);
    const now = context.currentTime;
    const returning = [...voices].find((voice) => voice.url === track.url);
    const offset = returning ? positionAt(returning, now) : resume?.url === track.url ? resume.offset : 0;
    const from = returning ? levelAt(returning.ramp, now) : 0;
    const overlapping = voices.size > 0;
    resume = null;
    for (const voice of [...voices]) if (voice !== current || voice === returning) drop(voice);
    if (current) fadeOut(current, now);
    const fadeSeconds = overlapping ? CROSSFADE_SECONDS : START_FADE_SECONDS;
    const loopEnd = Math.min(track.loopEnd, buffer.duration);
    const loopStart = track.loopStart < loopEnd ? track.loopStart : 0;
    const source = context.createBufferSource();
    const fade = context.createGain();
    source.buffer = buffer;
    source.loop = true;
    source.loopStart = loopStart;
    source.loopEnd = loopEnd;
    fade.gain.setValueAtTime(from, now);
    fade.gain.linearRampToValueAtTime(1, now + fadeSeconds);
    source.connect(fade);
    fade.connect(target.duck);
    const voice: Voice = {
      url: track.url,
      source,
      fade,
      loopStart,
      loopEnd,
      startedAt: now,
      offset,
      ramp: { from, to: 1, startsAt: now, endsAt: now + fadeSeconds },
    };
    source.onended = () => {
      release(voice);
      if (voices.size === 0) releaseChain();
    };
    source.start(0, offset);
    voices.add(voice);
    current = voice;
    decoded.delete(track.url);
    decoded.set(track.url, buffer);
  }

  function makeRoomForDecoding(): void {
    for (const url of [...decoded.keys()]) {
      if (decoded.size < MAX_DECODED_TRACKS) return;
      if (url === current?.url) continue;
      decoded.delete(url);
      for (const voice of [...voices]) if (voice.url === url) drop(voice);
    }
  }

  async function fetchTrack(context: AudioContext, track: MusicTrack): Promise<void> {
    const request = { url: track.url, abort: new AbortController() };
    loading = request;
    try {
      const bytes = await load(track.url, request.abort.signal);
      if (request.abort.signal.aborted) return;
      makeRoomForDecoding();
      const buffer = await context.decodeAudioData(bytes);
      if (!request.abort.signal.aborted) decoded.set(track.url, buffer);
    } catch (error) {
      if (!request.abort.signal.aborted) {
        failedUrl = track.url;
        console.warn(`롤플레잉 음악을 재생하지 못했습니다: ${track.title}`, error);
      }
    } finally {
      loading = null;
      sync();
    }
  }

  function connectRoom(): RoomAudio | null {
    if (!room) {
      room = audio();
      stopHearingRoom = room?.subscribe(sync) ?? null;
    }
    return room;
  }

  function watchContext(context: AudioContext): void {
    if (watched === context) return;
    watched?.removeEventListener("statechange", sync);
    watched = context;
    context.addEventListener("statechange", sync);
  }

  function sync(): void {
    if (disposed) return;
    const audioRoom = connectRoom();
    const wanted = active && !away && !document.hidden && getMusicSettings().on && audioRoom !== null && audioRoom.volume() > 0;
    if (!wanted) return halt();
    const context = audioRoom.context();
    watchContext(context);
    if (context.state !== "running") return halt();
    if (failedUrl !== scene?.url) failedUrl = null;
    if (loading && loading.url !== scene?.url) loading.abort.abort();
    applyLevels(audioRoom);
    if (!scene) {
      if (current) fadeOut(current, context.currentTime);
      return;
    }
    if (current?.url === scene.url) return;
    const buffer = decoded.get(scene.url);
    if (buffer) return start(context, audioRoom, scene, buffer);
    if (!loading && failedUrl !== scene.url) void fetchTrack(context, scene);
  }

  function wake(): void {
    if (active && !document.hidden && watched && watched.state !== "running") void watched.resume().catch(() => undefined);
  }

  const onHide = () => {
    away = true;
    sync();
  };
  const onShow = () => {
    away = false;
    wake();
    sync();
  };
  const onVisibility = () => {
    wake();
    sync();
  };
  const stopSettings = onMusicSettingsChange(sync);
  document.addEventListener?.("visibilitychange", onVisibility);
  if (typeof window !== "undefined") {
    window.addEventListener("pagehide", onHide);
    window.addEventListener("pageshow", onShow);
  }

  return {
    update(nextScene, nextActive) {
      scene = nextScene;
      active = nextActive;
      sync();
    },
    dispose() {
      if (disposed) return;
      halt();
      disposed = true;
      decoded.clear();
      stopSettings();
      stopHearingRoom?.();
      watched?.removeEventListener("statechange", sync);
      document.removeEventListener?.("visibilitychange", onVisibility);
      if (typeof window !== "undefined") {
        window.removeEventListener("pagehide", onHide);
        window.removeEventListener("pageshow", onShow);
      }
    },
  };
}
