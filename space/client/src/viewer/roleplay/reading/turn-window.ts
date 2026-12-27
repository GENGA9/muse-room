// @ts-nocheck
import { createElement } from "../../desktop/dom";
import { syncChildren } from "./dom-sync";

export const TURNS_AT_A_TIME = 8;

const TOP_REACH = 160;
const END_REACH = 48;
const START_GAP = 14;

export interface TurnEntry {
  id: string;
  signature: string;
  build(): HTMLElement;
}

export type Landing = { kind: "stay" } | { kind: "top" } | { kind: "end" } | { kind: "start-of"; id: string };

export interface TurnWindow {
  element: HTMLElement;
  sync(entries: readonly TurnEntry[], landing: Landing): void;
  land(landing: Landing): void;
  settle(): void;
  keepPlace(): void;
  reset(): void;
  connect(): void;
  disconnect(): void;
}

export function createTurnWindow(tail: HTMLElement): TurnWindow {
  const element = createElement("div", { className: "rd-flow", tabIndex: -1 });
  element.setAttribute("role", "log");
  element.setAttribute("aria-label", "이야기 본문");
  const earlier = createElement("button", { type: "button", className: "rd-earlier", textContent: "이전 이야기 더 보기", hidden: true });
  const list = createElement("div", { className: "rd-turns" });
  element.append(earlier, list, tail);

  let entries: readonly TurnEntry[] = [];
  let firstShownId: string | null = null;
  let atEnd = true;
  let place: { id: string; part: number } | null = null;
  let deferred: Landing | null = null;
  let keptTop: number | null = null;
  const built = new Map<string, { signature: string; node: HTMLElement }>();

  const observer = typeof ResizeObserver === "function" ? new ResizeObserver(() => comeIntoView()) : null;

  function comeIntoView(): void {
    if (element.clientHeight === 0) return;
    if (deferred) {
      const landing = deferred;
      deferred = null;
      keptTop = null;
      land(landing);
    } else if (keptTop !== null) {
      element.scrollTop = keptTop;
      keptTop = null;
      noticePlace();
    } else {
      returnToPlace();
    }
    fill();
  }

  function returnToPlace(): void {
    if (atEnd) {
      element.scrollTop = element.scrollHeight;
      return;
    }
    const node = place && built.get(place.id)?.node;
    if (!place || !node) return;
    const box = node.getBoundingClientRect();
    element.scrollTop += box.top + box.height * place.part - element.getBoundingClientRect().top;
  }

  function firstShown(): number {
    const index = entries.findIndex((entry) => entry.id === firstShownId);
    return index >= 0 ? index : Math.max(0, entries.length - TURNS_AT_A_TIME);
  }

  function draw(first: number): void {
    firstShownId = entries[first]?.id ?? null;
    const shown = entries.slice(first);
    const nodes = shown.map((entry) => {
      const known = built.get(entry.id);
      if (known?.signature === entry.signature) return known.node;
      const node = entry.build();
      built.set(entry.id, { signature: entry.signature, node });
      return node;
    });
    const ids = new Set(shown.map((entry) => entry.id));
    for (const id of [...built.keys()]) if (!ids.has(id)) built.delete(id);
    syncChildren(list, nodes);
    earlier.hidden = first === 0;
  }

  function showEarlier(): boolean {
    const first = firstShown();
    if (first === 0) return false;
    const fromBottom = element.scrollHeight - element.scrollTop;
    draw(Math.max(0, first - TURNS_AT_A_TIME));
    element.scrollTop = element.scrollHeight - fromBottom;
    return true;
  }

  function fill(): void {
    while (element.clientHeight > 0 && element.scrollHeight <= element.clientHeight + TOP_REACH && showEarlier());
  }

  function land(landing: Landing): void {
    if (observer && element.clientHeight === 0) {
      deferred = landing;
      return;
    }
    if (landing.kind === "top") element.scrollTop = 0;
    if (landing.kind === "end") element.scrollTop = element.scrollHeight;
    if (landing.kind === "start-of") {
      const node = built.get(landing.id)?.node;
      if (node) element.scrollTop += node.getBoundingClientRect().top - element.getBoundingClientRect().top - START_GAP;
    }
    noticePlace();
  }

  function noticePlace(): void {
    atEnd = element.scrollHeight - element.scrollTop - element.clientHeight <= END_REACH;
    const top = element.getBoundingClientRect().top;
    place = null;
    for (const [id, { node }] of built) {
      const box = node.getBoundingClientRect();
      if (box.top <= top && box.bottom > top && box.height > 0) place = { id, part: (top - box.top) / box.height };
    }
  }

  element.addEventListener("scroll", () => {
    if (element.clientHeight === 0) return;
    noticePlace();
    if (element.scrollTop < TOP_REACH) showEarlier();
  });
  earlier.addEventListener("click", () => {
    showEarlier();
    element.focus({ preventScroll: true });
  });

  return {
    element,
    sync(next, landing) {
      entries = next;
      draw(firstShown());
      if (landing.kind !== "stay") land(landing);
    },
    land,
    settle: fill,
    keepPlace() {
      if (element.clientHeight === 0) return;
      returnToPlace();
      fill();
    },
    reset() {
      entries = [];
      firstShownId = null;
      deferred = null;
      keptTop = null;
      place = null;
      built.clear();
      list.replaceChildren();
      earlier.hidden = true;
    },
    connect: () => observer?.observe(element),
    disconnect() {
      observer?.disconnect();
      if (element.clientHeight > 0) keptTop = element.scrollTop;
    },
  };
}
