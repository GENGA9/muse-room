import { useEffect } from "react";
import { api } from "./api";
import { emotionVoice } from "./emotion-voice";
import { lineVoice } from "./line-voice";
import { roleplayArt } from "./roleplay-art";
import { sceneMedia } from "./scene-media";
import { bootHomeRoom, createSpaceTransport, type HomeRoomHandle, type SpaceActionApi } from "./viewer-entry";
import "./space.css";

const DYNAMIC_ROOT_IDS = ["stage", "status-panel", "clock", "menu", "dialogue", "desk"] as const;

function clearDynamicRoots(): void {
  for (const id of DYNAMIC_ROOT_IDS) {
    const element = document.getElementById(id);
    if (element) element.replaceChildren();
  }
}

export function App() {
  useEffect(() => {
    document.documentElement.setAttribute("data-space-manual-boot", "true");
    clearDynamicRoots();
    let disposed = false;
    let handle: HomeRoomHandle | null = null;
    const transport = createSpaceTransport(api as unknown as SpaceActionApi, {
      sceneEntries: sceneMedia,
      roleplayArt,
      lineVoice,
      emotionVoice,
    });
    void bootHomeRoom(transport).then((room) => {
      if (disposed) {
        room.dispose();
        clearDynamicRoots();
      } else {
        handle = room;
      }
    });
    return () => {
      disposed = true;
      handle?.dispose();
      clearDynamicRoots();
    };
  }, []);

  return (
    <div id="muse-room">
      <div id="stage" />
      <main id="hud">
        <section id="status-panel" aria-label="뮤즈 상태" />
        <time id="clock" />
        <nav id="menu" aria-label="메뉴" />
        <div id="notes">
          <p id="scene-notice" role="status" />
          <p id="clip-pending" role="status" hidden />
          <div id="sound-prompt" hidden>
            <button id="sound-unlock" type="button" hidden>
              화면을 누르면 목소리가 켜집니다
            </button>
          </div>
        </div>
        <section id="dialogue" aria-label="뮤즈의 말" hidden />
      </main>
      <div id="desk" />
    </div>
  );
}
