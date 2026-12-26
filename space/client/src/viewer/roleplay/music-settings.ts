// @ts-nocheck
import { MUSIC_LOCAL_KEY, textSizeDeviceKind, TEXT_SIZE_DEVICE_QUERY } from "../home/space-settings";
import { isRecord, onStorageHydrated, readRawStored, writeStored } from "../home/storage";

export interface MusicSettings {
  on: boolean;
  volume: number;
}

export const DEFAULT_MUSIC_SETTINGS: MusicSettings = { on: true, volume: 0.35 };
export const MIN_MUSIC_VOLUME = 0.05;
export const MAX_MUSIC_VOLUME = 1;
const VOLUME_STEP = 0.1;

const listeners = new Set<() => void>();
const deviceSettings = new Map<string, MusicSettings>();

function roundVolume(volume: number): number {
  return Math.round(Math.min(MAX_MUSIC_VOLUME, Math.max(MIN_MUSIC_VOLUME, volume)) * 100) / 100;
}

function parseSettings(raw: string): MusicSettings {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return DEFAULT_MUSIC_SETTINGS;
    return {
      on: typeof parsed.on === "boolean" ? parsed.on : DEFAULT_MUSIC_SETTINGS.on,
      volume: typeof parsed.volume === "number" && Number.isFinite(parsed.volume) ? roundVolume(parsed.volume) : DEFAULT_MUSIC_SETTINGS.volume,
    };
  } catch {
    return DEFAULT_MUSIC_SETTINGS;
  }
}

function deviceKey(): string {
  return `${MUSIC_LOCAL_KEY}:${textSizeDeviceKind()}`;
}

function readDeviceSettings(): MusicSettings {
  const key = deviceKey();
  try {
    return parseSettings(localStorage.getItem(key) ?? "");
  } catch {
    return deviceSettings.get(key) ?? DEFAULT_MUSIC_SETTINGS;
  }
}

function rememberDeviceSettings(settings: MusicSettings): void {
  const key = deviceKey();
  deviceSettings.set(key, settings);
  try {
    localStorage.setItem(key, JSON.stringify(settings));
  } catch {
  }
}

let current = readDeviceSettings();

function apply(next: MusicSettings): void {
  if (next.on === current.on && next.volume === current.volume) return;
  current = next;
  for (const listener of listeners) listener();
}

export function getMusicSettings(): MusicSettings {
  return current;
}

export function setMusicSettings(next: MusicSettings): void {
  const settings = { on: next.on, volume: roundVolume(next.volume) };
  rememberDeviceSettings(settings);
  writeStored(MUSIC_LOCAL_KEY, settings);
  apply(settings);
}

export function toggleMusic(): void {
  setMusicSettings({ ...current, on: !current.on });
}

export function stepMusicVolume(direction: -1 | 1): void {
  setMusicSettings({ ...current, volume: current.volume + direction * VOLUME_STEP });
}

export function onMusicSettingsChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

onStorageHydrated(() => {
  const stored = readRawStored(MUSIC_LOCAL_KEY);
  if (stored === null) {
    apply(readDeviceSettings());
    return;
  }
  const settings = parseSettings(stored);
  rememberDeviceSettings(settings);
  apply(settings);
});

if (typeof window !== "undefined") {
  window.addEventListener("storage", ({ key }) => {
    if (key === null || key === deviceKey()) apply(readDeviceSettings());
  });
  if (typeof window.matchMedia === "function") {
    window.matchMedia(TEXT_SIZE_DEVICE_QUERY).addEventListener("change", () => apply(readDeviceSettings()));
  }
}
