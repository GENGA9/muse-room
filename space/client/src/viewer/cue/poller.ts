// @ts-nocheck
import { type Cue, parseCue } from "./schema";

const POLL_INTERVAL_MS = 350;
const REQUEST_TIMEOUT_MS = 2000;

export function pollCues(
  url: string,
  onCue: (cue: Cue, ageSeconds: number, isSnapshot: boolean) => void,
  onContact?: (reached: boolean) => void,
  schedule: (callback: () => void, delayMs: number) => void = (callback, delayMs) => window.setTimeout(callback, delayMs),
): void {
  let lastId: string | null = null;
  let isFirstResponse = true;

  const poll = async () => {
    let reached = false;
    try {
      const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      reached = response.ok;
      if (response.status === 200) {
        const cue = parseCue(await response.json(), response.url);
        if (cue && cue.id !== lastId) {
          lastId = cue.id;
          const ageMs = Number(response.headers.get("X-Cue-Age-Ms") ?? 0);
          onCue(cue, isFirstResponse && Number.isFinite(ageMs) ? ageMs / 1000 : 0, isFirstResponse);
        }
      }
      if (response.ok) isFirstResponse = false;
    } catch {}
    onContact?.(reached);
    schedule(poll, POLL_INTERVAL_MS);
  };

  void poll();
}
