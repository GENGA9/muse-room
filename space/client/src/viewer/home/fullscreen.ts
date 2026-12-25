// @ts-nocheck
import { createElement } from "../desktop/dom";
import { icon } from "./icons";

export interface FullscreenHandle {
  element: HTMLElement;
  dispose(): void;
}

export function mountFullscreenControl(container: HTMLElement, onUnavailable?: (message: string) => void): FullscreenHandle | null {
  if (!document.fullscreenEnabled || typeof document.documentElement.requestFullscreen !== "function") return null;
  const button = createElement("button", { id: "fullscreen-toggle", type: "button", className: "fullscreen-button" });

  const render = () => {
    const active = Boolean(document.fullscreenElement);
    button.innerHTML = icon(active ? "exitFullscreen" : "fullscreen");
    button.title = active ? "창 크기로" : "전체 화면";
    button.ariaLabel = button.title;
  };

  const dispose = () => {
    document.removeEventListener("fullscreenchange", render);
    button.remove();
  };

  const toggle = async () => {
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        onUnavailable?.("전체 화면을 끝내지 못했습니다. Esc 키를 눌러 주세요.");
      }
      render();
      return;
    }
    try {
      await document.documentElement.requestFullscreen();
      render();
    } catch {
      dispose();
      onUnavailable?.("이 화면은 전체 화면을 허용하지 않아 창 크기로 계속 사용합니다.");
    }
  };

  button.addEventListener("click", () => {
    void toggle();
  });
  document.addEventListener("fullscreenchange", render);
  render();
  container.append(button);

  return { element: button, dispose };
}
