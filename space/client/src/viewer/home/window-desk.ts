// @ts-nocheck
import { createElement } from "../desktop/dom";
import { icon } from "./icons";
import type { Size } from "./cover-geometry";
import { isRecord, readStored, writeStored } from "./storage";
import type { ScreenRect } from "./window-placement";
import { pixelsToSpot, raise, recallWindows, spotToPixels, type WindowMemory, type WindowSpot } from "./window-layout";
import {
  computeMotionOffset,
  WindowMotionController,
  type MotionPoint,
  type MotionTimerHost,
  type WindowMotionSnapshot,
} from "./window-motion";

const STORAGE_KEY = "muse.home.windows";
const SNAP_DISTANCE = 24;

export interface DeskWindow {
  id: string;
  title: string;
  content: HTMLElement;
  firstSpot: WindowSpot;
  onOpen?(): void;
  onClose?(): void;
  fillsScreen?(): boolean;
  dock?(desk: Size): ScreenRect;
}

export interface WindowDeskOptions {
  anchorFor?: (id: string) => HTMLElement | null;
  arrange?: (preferred: ScreenRect, desk: Size, others: ScreenRect[]) => ScreenRect;
}

interface Arrangement {
  key: string;
  left: number;
  top: number;
}

interface Frame {
  spec: DeskWindow;
  element: HTMLElement;
}

const browserTimers: MotionTimerHost = {
  schedule: (callback, delayMs) => window.setTimeout(callback, delayMs),
  cancel: (timerId) => window.clearTimeout(timerId),
};

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
    : false;
}

export class WindowDesk {
  private readonly frames = new Map<string, Frame>();
  private readonly motion: WindowMotionController;
  private readonly arrangements = new Map<string, Arrangement>();
  private memory: WindowMemory[];
  private readonly resized = new ResizeObserver(() => this.placeAll());
  private remembered = readStored(STORAGE_KEY);

  constructor(
    private readonly desk: HTMLElement,
    specs: DeskWindow[],
    private readonly onChange: (openIds: ReadonlySet<string>) => void,
    private readonly options?: WindowDeskOptions,
  ) {
    this.memory = recallWindows(
      this.remembered,
      specs.map(({ id, firstSpot, dock }) => ({ id, open: false, ...firstSpot, docks: dock !== undefined })),
    ).map((entry) => (specs.find(({ id }) => id === entry.id)?.fillsScreen?.() ? { ...entry, open: false } : entry));
    this.motion = new WindowMotionController(
      new Map(this.memory.map(({ id, open }) => [id, open])),
      browserTimers,
      prefersReducedMotion,
      (id, snapshot) => this.applyMotion(id, snapshot),
    );
    this.resized.observe(desk);
    for (const spec of specs) this.mount(spec);
    this.apply();
    for (const { id, open } of this.memory) if (open) this.frames.get(id)!.spec.onOpen?.();
  }

  reload(): void {
    this.remembered = readStored(STORAGE_KEY);
    const defaults = this.memory.map(({ id }) => {
      const { firstSpot, dock } = this.frames.get(id)!.spec;
      return { id, open: false, ...firstSpot, docks: dock !== undefined };
    });
    const before = new Set(this.memory.filter(({ open }) => open).map(({ id }) => id));
    this.memory = recallWindows(this.remembered, defaults).map((entry) =>
      this.frames.get(entry.id)!.spec.fillsScreen?.() ? { ...entry, open: before.has(entry.id) } : entry,
    );
    this.arrangements.clear();
    for (const { id, open } of this.memory) {
      if (open === before.has(id)) continue;
      const { spec } = this.frames.get(id)!;
      if (open) {
        this.motion.open(id, false);
        spec.onOpen?.();
      } else {
        this.motion.close(id, false);
        spec.onClose?.();
      }
    }
    this.apply();
  }

  register(spec: DeskWindow): void {
    const current = new Map(this.memory.map((entry) => [entry.id, entry]));
    const defaults = [...this.memory, { id: spec.id, open: false, ...spec.firstSpot }];
    this.memory = recallWindows(this.remembered, defaults).map((entry) => current.get(entry.id) ?? entry);
    const open = this.isOpen(spec.id);
    this.motion.register(spec.id, open);
    this.mount(spec);
    this.apply();
    if (open) spec.onOpen?.();
  }

  private mount(spec: DeskWindow): void {
    const frame = this.createFrame(spec);
    const open = this.isOpen(spec.id);
    frame.element.hidden = !open;
    frame.element.inert = !open;
    frame.element.dataset.motion = open ? "open" : "closed";
    this.frames.set(spec.id, frame);
    this.desk.append(frame.element);
    this.resized.observe(frame.element);
  }

  has(id: string): boolean {
    return this.frames.has(id);
  }

  retitle(id: string, title: string): void {
    const element = this.frames.get(id)?.element;
    if (!element) return;
    element.querySelector("h2")!.textContent = title;
    const close = element.querySelector(".window-close")!;
    close.ariaLabel = `${title} 닫기`;
  }

  rearrange(): void {
    this.arrangements.clear();
    this.placeAll();
  }

  isOpen(id: string): boolean {
    return this.memory.some((entry) => entry.id === id && entry.open);
  }

  toggle(id: string): void {
    const front = this.memory.filter(({ open }) => open).at(-1);
    if (front?.id === id) this.close(id);
    else this.open(id, { fromAnchor: true });
  }

  open(id: string, options?: { fromAnchor?: boolean }): void {
    this.memory = raise(this.memory, id).map((entry) => (entry.id === id ? { ...entry, open: true } : entry));
    this.save();
    this.motion.open(id, options?.fromAnchor ?? false);
    const { spec, element } = this.frames.get(id)!;
    spec.onOpen?.();
    const firstFocus = spec.fillsScreen?.() ? null : element.querySelector<HTMLElement>("[data-first-focus]");
    (firstFocus ?? element).focus({ preventScroll: true });
  }

  close(id: string): void {
    if (!this.isOpen(id)) return;
    this.memory = this.memory.map((entry) => (entry.id === id ? { ...entry, open: false } : entry));
    this.arrangements.delete(id);
    this.save();
    this.options?.anchorFor?.(id)?.focus({ preventScroll: true });
    this.motion.close(id, true);
    this.frames.get(id)?.spec.onClose?.();
  }

  private bringToFront(id: string): void {
    if (!this.isOpen(id) || this.memory.at(-1)?.id === id) return;
    this.memory = raise(this.memory, id);
    this.save();
  }

  private save(): void {
    const unavailable = Array.isArray(this.remembered)
      ? this.remembered.filter((entry) => isRecord(entry) && typeof entry.id === "string" && !this.frames.has(entry.id))
      : [];
    this.remembered = [...unavailable, ...this.memory];
    writeStored(STORAGE_KEY, this.remembered);
    this.apply();
  }

  private apply(): void {
    this.memory.forEach(({ id }, order) => {
      const { element } = this.frames.get(id)!;
      element.style.zIndex = String(order + 1);
    });
    this.placeAll();
    this.onChange(new Set(this.memory.filter(({ open }) => open).map(({ id }) => id)));
  }

  private applyMotion(id: string, snapshot: WindowMotionSnapshot): void {
    const frame = this.frames.get(id);
    if (!frame) return;
    const { element } = frame;
    if (snapshot.phase === "opening") {
      element.inert = false;
      element.hidden = false;
      const entry = this.memory.find((item) => item.id === id);
      if (entry) this.place(entry);
      this.updateMotionOffset(id, element, snapshot.fromAnchor);
      if (!snapshot.wasVisible) {
        element.dataset.motion = "prepare-open";
        void element.offsetWidth;
      }
      element.dataset.motion = "opening";
      return;
    }
    if (snapshot.phase === "open") {
      element.inert = false;
      element.hidden = false;
      element.dataset.motion = "open";
      return;
    }
    if (snapshot.phase === "closing") {
      element.inert = true;
      this.updateMotionOffset(id, element, snapshot.fromAnchor);
      element.dataset.motion = "closing";
      return;
    }
    element.inert = true;
    element.hidden = true;
    element.dataset.motion = "closed";
  }

  private updateMotionOffset(id: string, element: HTMLElement, fromAnchor: boolean): void {
    const anchorPoint = fromAnchor ? this.anchorPointFor(id) : null;
    const deskRect = this.desk.getBoundingClientRect();
    const offset = computeMotionOffset(
      {
        left: deskRect.left + element.offsetLeft,
        top: deskRect.top + element.offsetTop,
        width: element.offsetWidth,
        height: element.offsetHeight,
      },
      anchorPoint,
    );
    element.style.setProperty("--motion-x", `${offset.x}px`);
    element.style.setProperty("--motion-y", `${offset.y}px`);
    element.style.setProperty("--motion-scale", String(offset.scale));
  }

  private anchorPointFor(id: string): MotionPoint | null {
    const anchor = this.options?.anchorFor?.(id);
    if (!anchor) return null;
    const rect = anchor.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return null;
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }

  private placeAll(): void {
    for (const entry of this.memory) {
      if (this.motion.phaseOf(entry.id) !== "closed") this.place(entry);
    }
  }

  private place({ id, x, y, moved }: WindowMemory): void {
    const { spec, element } = this.frames.get(id)!;
    const fills = spec.fillsScreen?.() ?? false;
    element.toggleAttribute("data-fill", fills);
    if (fills) {
      Object.assign(element.style, { left: "", top: "", width: "", height: "" });
      return;
    }
    const desk = this.deskSize();
    const dock = spec.dock?.(desk);
    element.style.width = dock ? `${dock.width}px` : "";
    element.style.height = dock ? `${dock.height}px` : "";
    const size = this.sizeOf(element);
    const preferred = { ...spotToPixels({ x, y }, desk, size), ...size };
    const { left, top } = moved ? preferred : (dock ?? this.arranged(id, preferred, desk));
    element.style.left = `${left}px`;
    element.style.top = `${top}px`;
  }

  private arranged(id: string, preferred: ScreenRect, desk: Size): { left: number; top: number } {
    if (!this.options?.arrange || preferred.width === 0) return preferred;
    const key = `${desk.width}x${desk.height}:${preferred.width}x${preferred.height}`;
    const known = this.arrangements.get(id);
    if (known?.key === key) return known;
    const { left, top } = this.options.arrange(preferred, desk, this.settledWindows(id));
    this.arrangements.set(id, { key, left, top });
    return { left, top };
  }

  private settledWindows(exceptId: string): ScreenRect[] {
    return this.memory
      .filter(({ id, open, moved }) => {
        const { spec } = this.frames.get(id)!;
        if (id === exceptId || !open || spec.fillsScreen?.()) return false;
        return moved || spec.dock !== undefined || this.arrangements.has(id);
      })
      .flatMap(({ id }) => {
        const { element } = this.frames.get(id)!;
        const window = { left: element.offsetLeft, top: element.offsetTop, ...this.sizeOf(element) };
        const bar = element.querySelector<HTMLElement>(".window-bar")!;
        return [window, { ...window, height: bar.offsetTop + bar.offsetHeight }];
      });
  }

  private deskSize() {
    return { width: this.desk.clientWidth, height: this.desk.clientHeight };
  }

  private sizeOf(element: HTMLElement) {
    return { width: element.offsetWidth, height: element.offsetHeight };
  }

  private createFrame(spec: DeskWindow): Frame {
    const titleId = `window-title-${spec.id}`;
    const element = createElement("section", { className: "window", tabIndex: -1 });
    element.dataset.window = spec.id;
    element.setAttribute("role", "dialog");
    element.setAttribute("aria-labelledby", titleId);
    const bar = createElement("header", { className: "window-bar" });
    const close = createElement("button", { type: "button", className: "window-close", title: "닫기", ariaLabel: `${spec.title} 닫기` });
    close.innerHTML = icon("close");
    close.addEventListener("click", () => this.close(spec.id));
    bar.append(createElement("h2", { id: titleId, textContent: spec.title }), close);
    const body = createElement("div", { className: "window-body" });
    body.append(spec.content);
    element.append(bar, body);

    element.addEventListener("pointerdown", () => this.bringToFront(spec.id));
    element.addEventListener("focusin", () => this.bringToFront(spec.id));
    element.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !event.isComposing) this.close(spec.id);
    });
    element.addEventListener("transitionend", (event) => {
      if (event.target !== element) return;
      if (event.propertyName !== "transform" && event.propertyName !== "opacity") return;
      const phase = this.motion.phaseOf(spec.id);
      if (phase !== "opening" && phase !== "closing") return;
      if (!prefersReducedMotion() && event.propertyName !== "transform") return;
      this.motion.finish(spec.id, this.motion.tokenOf(spec.id));
    });
    this.makeDraggable(spec.id, element, bar);
    return { spec, element };
  }

  private returnToDock(id: string, element: HTMLElement): void {
    const { spec } = this.frames.get(id)!;
    const dock = spec.dock?.(this.deskSize());
    if (!dock) return;
    const gap = dock.left + dock.width - (element.offsetLeft + element.offsetWidth);
    if (Math.abs(gap) > SNAP_DISTANCE) return;
    this.memory = this.memory.map((entry) => (entry.id === id ? { id, open: entry.open, ...spec.firstSpot } : entry));
  }

  private makeDraggable(id: string, element: HTMLElement, bar: HTMLElement): void {
    let grip: { x: number; y: number } | null = null;
    bar.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || element.hasAttribute("data-fill") || (event.target as Element).closest("button")) return;
      grip = { x: event.clientX - element.offsetLeft, y: event.clientY - element.offsetTop };
      bar.setPointerCapture(event.pointerId);
      element.classList.add("dragging");
    });
    bar.addEventListener("pointermove", (event) => {
      if (!grip) return;
      const spot = pixelsToSpot(event.clientX - grip.x, event.clientY - grip.y, this.deskSize(), this.sizeOf(element));
      const offDock = this.frames.get(id)!.spec.dock !== undefined;
      this.memory = this.memory.map((entry) =>
        entry.id === id ? { ...entry, ...spot, moved: true, ...(offDock && { offDock }) } : entry,
      );
      this.placeAll();
    });
    bar.addEventListener("lostpointercapture", () => {
      grip = null;
      element.classList.remove("dragging");
      this.returnToDock(id, element);
      this.save();
    });
  }
}
