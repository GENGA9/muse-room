// @ts-nocheck
import type { SoundReactor } from "./reactor";

export function bindSoundUnlock(button: HTMLButtonElement, sound: SoundReactor): void {
  sound.watchLock((unlocked) => (button.hidden = unlocked));
  const unlock = () => sound.unlock();
  window.addEventListener("click", unlock);
  window.addEventListener("keydown", unlock);
}
