// @ts-nocheck
import { DEFAULT_AUDIO_SETTINGS, type AudioSettings } from "./audio/settings";
export type RunPlace = "local" | "cloud" | "space";
export interface ViewerConfig {
  cueUrl: string;
  runPlace: RunPlace;
  audio: AudioSettings;
  homeSleepMinutes: number;
}
export function resolveRunPlace(place: unknown): RunPlace {
  return place === "cloud" || place === "space" ? place : "local";
}
export async function loadConfig(_query?: URLSearchParams): Promise<ViewerConfig> {
  return { cueUrl: "space://muse-room", runPlace: "space", audio: DEFAULT_AUDIO_SETTINGS, homeSleepMinutes: 10 };
}
