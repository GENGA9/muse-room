// @ts-nocheck
import { createElement } from "../desktop/dom";
import {
  getMusicSettings,
  MAX_MUSIC_VOLUME,
  MIN_MUSIC_VOLUME,
  onMusicSettingsChange,
  stepMusicVolume,
  toggleMusic,
} from "./music-settings";

export interface MusicControl {
  element: HTMLElement;
  connect(): void;
  disconnect(): void;
}

export function createMusicControl(): MusicControl {
  const element = createElement("div", { className: "rp-music" });
  element.setAttribute("role", "group");
  element.setAttribute("aria-label", "배경음악");
  const button = (textContent: string, ariaLabel: string, className: string) =>
    createElement("button", { type: "button", className: `rp-icon-btn rp-music-btn ${className}`, textContent, ariaLabel });
  const power = button("", "배경음악 켜기", "rp-music-power");
  const quieter = button("−", "음악 소리 작게", "rp-music-quieter");
  const louder = button("+", "음악 소리 크게", "rp-music-louder");
  const value = createElement("span", { className: "rp-music-value" });
  value.setAttribute("role", "status");
  element.append(createElement("span", { className: "rp-music-label", textContent: "음악" }), power, quieter, value, louder);

  let stopListening: (() => void) | null = null;

  function sync(): void {
    const { on, volume } = getMusicSettings();
    const focused = document.activeElement;
    power.textContent = on ? "켜짐" : "꺼짐";
    power.setAttribute("aria-pressed", String(on));
    value.textContent = `${Math.round(volume * 100)}%`;
    quieter.disabled = !on || volume <= MIN_MUSIC_VOLUME;
    louder.disabled = !on || volume >= MAX_MUSIC_VOLUME;
    if (focused === quieter && quieter.disabled) power.focus();
    if (focused === louder && louder.disabled) power.focus();
  }

  power.addEventListener("click", () => toggleMusic());
  quieter.addEventListener("click", () => stepMusicVolume(-1));
  louder.addEventListener("click", () => stepMusicVolume(1));
  sync();

  return {
    element,
    connect() {
      stopListening?.();
      stopListening = onMusicSettingsChange(sync);
      sync();
    },
    disconnect() {
      stopListening?.();
      stopListening = null;
    },
  };
}
