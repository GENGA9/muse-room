// @ts-nocheck
import { createElement } from "../desktop/dom";

export const BACKDROP_FADE_MS = 450;
export const SPEAKER_CHANGE_GRACE_MS = 120;

export interface BackdropSource {
  url: string;
  blurred: boolean;
}

export interface StageTools {
  load?(url: string): Promise<void>;
  reducedMotion?(): boolean;
  delay?(callback: () => void, ms: number): void;
}

async function decodeImage(url: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export interface Backdrop {
  show(candidates: readonly BackdropSource[]): Promise<void>;
  clear(): void;
}

export function createBackdrop(host: HTMLElement, tools: StageTools = {}): Backdrop {
  const load = tools.load ?? decodeImage;
  const reducedMotion = tools.reducedMotion ?? prefersReducedMotion;
  const delay = tools.delay ?? ((callback: () => void, ms: number) => void setTimeout(callback, ms));
  let layers: HTMLImageElement[] = [];
  let wanted = "";
  let request = 0;

  function dropLayersBefore(layer: HTMLImageElement | null): void {
    const keepFrom = layer ? layers.indexOf(layer) : layers.length;
    if (keepFrom < 0) return;
    for (const old of layers.splice(0, keepFrom)) old.remove();
  }

  function place(source: BackdropSource | null): void {
    host.dataset.empty = String(source === null);
    if (!source) {
      dropLayersBefore(null);
      return;
    }
    const layer = createElement("img", { className: "rp-backdrop-layer", src: source.url, alt: "" });
    layer.dataset.blurred = String(source.blurred);
    const fade = layers.length > 0 && !reducedMotion();
    if (fade) layer.dataset.entering = "true";
    host.append(layer);
    layers.push(layer);
    if (!fade) {
      dropLayersBefore(layer);
      return;
    }
    void layer.offsetWidth;
    delete layer.dataset.entering;
    delay(() => dropLayersBefore(layer), BACKDROP_FADE_MS);
  }

  return {
    async show(candidates) {
      const key = JSON.stringify(candidates);
      if (key === wanted) return;
      wanted = key;
      const current = ++request;
      for (const source of candidates) {
        try {
          await load(source.url);
        } catch {
          if (current !== request) return;
          continue;
        }
        if (current !== request) return;
        place(source);
        return;
      }
      place(null);
    },
    clear() {
      request += 1;
      wanted = "";
      place(null);
    },
  };
}

interface FigurePage {
  speaker: string | null;
  hideOnSpeakerChange: boolean;
  preload?: readonly string[];
}

export interface Figure {
  show(candidates: readonly string[], page?: FigurePage): Promise<void>;
  clear(): void;
}

type PortraitCache = Map<string, HTMLImageElement | void>;

interface PendingPortrait {
  cache: PortraitCache;
  loaded: Promise<void>;
}

export function createFigure(host: HTMLElement, tools: StageTools = {}): Figure {
  const load = tools.load ?? decodeImage;
  const delay = tools.delay ?? ((callback: () => void, ms: number) => void setTimeout(callback, ms));
  const image = createElement("img", { className: "rp-actor", alt: "", hidden: true });
  host.append(image);
  const pending = new Map<string, PendingPortrait>();
  let ready: PortraitCache = new Map();
  let queued = new Set<string>();
  let shown: string | null = null;
  let shownPortrait: HTMLImageElement | void;
  let shownSpeaker: string | null = null;
  let request = 0;
  let showing = false;
  let preloading = false;

  async function loadPortrait(url: string): Promise<void> {
    const existing = pending.get(url);
    if (existing) {
      existing.cache = ready;
      return existing.loaded;
    }
    const entry: PendingPortrait = {
      cache: ready,
      loaded: load(url).then(
        (portrait) => {
          entry.cache.set(url, portrait);
          pending.delete(url);
        },
        (error: unknown) => {
          pending.delete(url);
          throw error;
        },
      ),
    };
    pending.set(url, entry);
    return entry.loaded;
  }

  async function preload(): Promise<void> {
    if (preloading) return;
    preloading = true;
    try {
      while (!showing) {
        const url = queued.values().next().value;
        if (url === undefined) break;
        queued.delete(url);
        if (url === shown || ready.has(url)) continue;
        try {
          await loadPortrait(url);
        } catch {
          continue;
        }
      }
    } finally {
      preloading = false;
    }
  }

  return {
    async show(candidates, page) {
      if (page?.preload) {
        ready = new Map(shown === null ? [] : [[shown, shownPortrait]]);
        queued = new Set(page.preload);
      }
      const current = ++request;
      showing = true;
      const speaker = page?.speaker ?? null;
      let waitingToHide = Boolean(page?.hideOnSpeakerChange && speaker !== shownSpeaker && !image.hidden);
      try {
        for (const url of new Set(candidates)) {
          queued.delete(url);
          if (url !== shown && !ready.has(url)) {
            if (waitingToHide) {
              waitingToHide = false;
              delay(() => {
                if (current === request && showing) image.hidden = true;
              }, SPEAKER_CHANGE_GRACE_MS);
            }
            try {
              await loadPortrait(url);
            } catch {
              if (current !== request) return;
              continue;
            }
            if (current !== request) return;
          }
          if (url !== shown) {
            image.src = url;
            shown = url;
            shownPortrait = ready.get(url);
          }
          shownSpeaker = speaker;
          image.hidden = false;
          return;
        }
        image.hidden = true;
      } finally {
        if (current === request) {
          showing = false;
          void preload();
        }
      }
    },
    clear() {
      request += 1;
      showing = false;
      queued.clear();
      ready = new Map();
      shownSpeaker = null;
      image.hidden = true;
    },
  };
}
