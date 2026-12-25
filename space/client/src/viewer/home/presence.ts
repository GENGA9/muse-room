// @ts-nocheck
export const WELCOME_AWAY_MS = 4 * 60 * 60 * 1000;
export const PRESENT_AT_KEY = "muse.home.present-at";
export const PRESENCE_BEAT_MS = 30_000;

type PresenceStore = Pick<Storage, "getItem" | "setItem">;

export class Presence {
  private seenAt: number | null = null;

  constructor(private readonly store: () => PresenceStore = () => localStorage) {}

  isAway(): boolean {
    const seenAt = this.lastSeenAt();
    return seenAt === null || Date.now() - seenAt >= WELCOME_AWAY_MS;
  }

  mark(): void {
    this.seenAt = Date.now();
    try {
      this.store().setItem(PRESENT_AT_KEY, String(this.seenAt));
    } catch {
    }
  }

  arrive(): boolean {
    const away = this.isAway();
    this.mark();
    return away;
  }

  private lastSeenAt(): number | null {
    let stored = 0;
    try {
      stored = Number(this.store().getItem(PRESENT_AT_KEY));
    } catch {
    }
    const known = [stored, this.seenAt ?? 0].filter((at) => Number.isFinite(at) && at > 0);
    return known.length > 0 ? Math.max(...known) : null;
  }
}

export function watchPresence(
  presence: Presence,
  onArrival: () => void,
  page: Pick<Document, "hidden" | "addEventListener" | "removeEventListener"> = document,
  frame: Pick<Window, "addEventListener" | "removeEventListener"> = window,
): () => void {
  const arrive = () => {
    if (!page.hidden && presence.arrive()) onArrival();
  };
  const onVisibility = () => {
    if (page.hidden) presence.mark();
    else arrive();
  };
  const onPageHide = () => {
    if (!page.hidden) presence.mark();
  };
  page.addEventListener("visibilitychange", onVisibility);
  frame.addEventListener("pagehide", onPageHide);
  const beat = setInterval(arrive, PRESENCE_BEAT_MS);
  arrive();
  return () => {
    clearInterval(beat);
    page.removeEventListener("visibilitychange", onVisibility);
    frame.removeEventListener("pagehide", onPageHide);
  };
}
