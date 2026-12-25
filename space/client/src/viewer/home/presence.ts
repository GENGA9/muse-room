// @ts-nocheck
export const WELCOME_AWAY_MS = 4 * 60 * 60 * 1000;
export const PRESENT_AT_KEY = "muse.home.present-at";
export const PRESENCE_BEAT_MS = 30_000;

type PresenceStore = Pick<Storage, "getItem" | "setItem">;

export class Presence {
  private seenAt: number | null = null;
  private owedSince: number | null = null;

  constructor(private readonly store: () => PresenceStore = () => localStorage) {}

  isAway(): boolean {
    const seenAt = this.lastSeenAt();
    return seenAt === null || Date.now() - seenAt >= WELCOME_AWAY_MS;
  }

  mark(): void {
    this.seenAt = Date.now();
    if (this.owedSince !== null && !this.greetedElsewhere()) return;
    try {
      this.store().setItem(PRESENT_AT_KEY, String(this.seenAt));
    } catch {
    }
  }

  arrive(): boolean {
    const away = this.isAway();
    if (away) this.owe();
    else this.mark();
    return away;
  }

  owe(): void {
    if (this.owedSince === null || this.greetedElsewhere()) this.owedSince = this.storedAt();
    this.mark();
  }

  settle(): void {
    this.owedSince = null;
    this.mark();
  }

  greetedElsewhere(): boolean {
    return this.owedSince !== null && this.storedAt() > this.owedSince;
  }

  private lastSeenAt(): number | null {
    const latest = Math.max(this.storedAt(), this.seenAt ?? 0);
    return latest > 0 ? latest : null;
  }

  private storedAt(): number {
    let stored = 0;
    try {
      stored = Number(this.store().getItem(PRESENT_AT_KEY));
    } catch {
    }
    return Number.isFinite(stored) && stored > 0 ? stored : 0;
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
