// @ts-nocheck
import { createElement } from "../desktop/dom";

export const BACKDROP_FADE_MS = 450;

export interface BackdropSource {
  url: string;
  blurred: boolean;
}

export interface StageTools {
  load?(url: string): Promise<void>;
  reducedMotion?(): boolean;
  delay?(callback: () => void, ms: number): void;
}

async function decodeImage(url: string): Promise<void> {
  const image = new Image();
  image.src = url;
  await image.decode();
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

export interface Figure {
  show(candidates: readonly string[]): Promise<void>;
}

export function createFigure(host: HTMLElement, tools: StageTools = {}): Figure {
  const load = tools.load ?? decodeImage;
  const image = createElement("img", { className: "rp-actor", alt: "", hidden: true });
  host.append(image);
  let shown: string | null = null;
  let request = 0;

  function reveal(url: string): void {
    if (url !== shown) {
      image.src = url;
      shown = url;
    }
    image.hidden = false;
  }

  return {
    async show(candidates) {
      const current = ++request;
      for (const url of candidates) {
        if (url !== shown) {
          try {
            await load(url);
          } catch {
            if (current !== request) return;
            continue;
          }
          if (current !== request) return;
        }
        reveal(url);
        return;
      }
      image.hidden = true;
    },
  };
}
