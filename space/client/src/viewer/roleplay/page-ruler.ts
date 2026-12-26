// @ts-nocheck
import { createElement } from "../desktop/dom";
import { type Block, renderBlocks } from "./markdown";
import { PAGE_SPLIT_LIMIT, type PageSplitter, paginateToFit } from "./vn";

const AVERAGE_LETTER_WIDTH = 0.8;

export interface PageLayout {
  key: string;
  split: PageSplitter;
}

export interface PageBox {
  width: number;
  height: number;
  fontSize: number;
  lineHeight: number;
}

export interface PageRuler {
  layout(): PageLayout | null;
  forget(): void;
}

export function estimatePageLimit({ width, height, fontSize, lineHeight }: PageBox): number {
  const lines = Math.max(1, Math.floor(height / lineHeight));
  const letters = Math.max(1, Math.floor(width / (fontSize * AVERAGE_LETTER_WIDTH)));
  return Math.min(PAGE_SPLIT_LIMIT, lines * letters);
}

export function createPageRuler(host: HTMLElement): PageRuler {
  let box: { dialogue: HTMLElement; nameplate: HTMLElement; page: HTMLElement } | null = null;
  let current: PageLayout | null = null;

  function rulerBox() {
    if (box) return box;
    const dialogue = createElement("div", { className: "rp-dialogue rp-dialogue-ruler" });
    dialogue.setAttribute("aria-hidden", "true");
    const nameplate = createElement("b", { className: "rp-nameplate", textContent: "가" });
    const page = createElement("div", { className: "rp-page" });
    dialogue.append(nameplate, page, createElement("div", { className: "rp-page-footer" }));
    host.append(dialogue);
    box = { dialogue, nameplate, page };
    return box;
  }

  return {
    layout() {
      if (!host.clientWidth) return null;
      const { nameplate, page } = rulerBox();
      const { fontSize, lineHeight } = getComputedStyle(page);
      const measure = (named: boolean): PageBox => {
        nameplate.hidden = !named;
        return {
          width: page.clientWidth,
          height: page.clientHeight,
          fontSize: parseFloat(fontSize),
          lineHeight: parseFloat(lineHeight),
        };
      };
      const boxes = { named: measure(true), plain: measure(false) };
      const key = JSON.stringify(boxes);
      if (current?.key === key) return current;
      const known = new Map<string, Block[][]>();
      current = {
        key,
        split(text, named) {
          const textKey = `${named}:${text}`;
          const ready = known.get(textKey);
          if (ready) return ready;
          nameplate.hidden = !named;
          const pages = paginateToFit(text, estimatePageLimit(named ? boxes.named : boxes.plain), (blocks) => {
            page.replaceChildren(...renderBlocks(blocks));
            return page.scrollHeight <= page.clientHeight + 1;
          });
          page.replaceChildren();
          known.set(textKey, pages);
          return pages;
        },
      };
      return current;
    },
    forget() {
      current = null;
    },
  };
}
