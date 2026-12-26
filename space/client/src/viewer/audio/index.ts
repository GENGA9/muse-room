// @ts-nocheck
import { SoundReactor, type AudioByteLoader, type RoomAudio } from "./reactor";
import type { AudioSettings } from "./settings";
import type { AudioReactiveInput } from "./state";

export { SoundReactor, type AudioByteLoader, type RoomAudio, type SoundStatus } from "./reactor";
export { type AudioSettings, BAND_NAMES } from "./settings";
export { type AudioReactiveInput, AudioReactiveState } from "./state";

let activeReactor: SoundReactor | null = null;

export function createSoundReactor(
  settings: AudioSettings,
  target: AudioReactiveInput,
  loadAudio?: AudioByteLoader,
): SoundReactor {
  activeReactor = new SoundReactor(settings, target, loadAudio);
  return activeReactor;
}

export function roomAudio(): RoomAudio | null {
  return activeReactor?.roomAudio() ?? null;
}

export function speak(audioUrl: string | Blob): Promise<void> {
  if (!activeReactor) return Promise.reject(new Error("소리 반응이 아직 준비되지 않았습니다."));
  return activeReactor.speak(audioUrl);
}
