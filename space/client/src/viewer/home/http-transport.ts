import { loadConfig } from "../config";
import { pollCues } from "../cue/poller";
import { CueServerDesk } from "../cue/voice-turn";
import { postToInbox } from "../desktop/inbox-client";
import { watchReadReceipts } from "../desktop/read-receipts";
import { createAppDataClient } from "./app-data";
import type { RoomTransport } from "./room-transport";
import { loadSceneCatalog } from "./scene-choice";

export function createHttpTransport(): RoomTransport {
  return {
    mode: "http",
    registerDynamicApps: true,
    showFullscreenButton: false,
    loadConfig(query) {
      return loadConfig(query);
    },
    loadSceneCatalog() {
      return loadSceneCatalog();
    },
    async loadHomeVoiceIndex(folderUrl) {
      const response = await fetch(new URL("index.json", folderUrl), { cache: "no-cache" });
      const names: unknown = response.ok ? await response.json() : [];
      return Array.isArray(names) ? names.filter((name): name is string => typeof name === "string") : [];
    },
    createAppData(cueUrl, id) {
      return createAppDataClient(cueUrl, id);
    },
    createVoiceDesk(cueUrl) {
      return new CueServerDesk(new URL("voice", cueUrl).href, "home");
    },
    createCueSource(cueUrl) {
      return {
        start(onCue, onContact, schedule) {
          pollCues(cueUrl, onCue, onContact, schedule);
          return () => {};
        },
      };
    },
    createInbox(cueUrl) {
      const inboxUrl = new URL("inbox", cueUrl).href;
      const statusUrl = new URL("inbox/status", cueUrl).href;
      return {
        send(text) {
          return postToInbox(inboxUrl, text);
        },
        watchReceipts(log, onRead) {
          watchReadReceipts(statusUrl, log, onRead);
          return () => {};
        },
      };
    },
  };
}
