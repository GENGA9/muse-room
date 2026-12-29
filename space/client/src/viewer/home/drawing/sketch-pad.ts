// @ts-nocheck
import { createElement } from "../../desktop/dom";
import { PAPER, type Picture } from "./contract";
import { clearPaper, paintPath, pictureOf } from "./paint";
import { PEN_COLORS, PEN_WIDTHS, Sketch, type Pen, type SketchStroke } from "./sketch";
import { pathLength, type Point } from "./strokes";
import { KOREAN_TEXTS, type Texts } from "./texts";

export interface SketchPadHost {
  onTouchStroke(active: boolean): void;
  onFirstStroke(): void;
  onColorChange(): void;
  onMuchErased(): void;
  onSketch(): void;
  texts?(): Texts;
}

const LEAST_STEP = 0.35;
const MUCH_ERASED = 160;
const MANY_STROKES = 3;

function midpointPath(points: readonly Point[]): Point[] {
  if (points.length < 3) return [...points];
  const middles = points.slice(1).map((point, index) => ({ x: (points[index]!.x + point.x) / 2, y: (points[index]!.y + point.y) / 2 }));
  return [points[0]!, ...middles, points.at(-1)!];
}

export class SketchPad {
  readonly canvas = createElement("canvas", { className: "drawing-paper drawing-pad", ariaLabel: KOREAN_TEXTS.pad });
  readonly pen: Pen = { color: PEN_COLORS[0]!.color, width: PEN_WIDTHS[1]!.width, erasing: false };
  private readonly sketch = new Sketch();
  private readonly listeners = new AbortController();
  private open = false;
  private active: { id: number; stroke: SketchStroke; touch: boolean } | null = null;
  private erased = 0;
  private usedColor: string | null = null;

  constructor(private readonly host: SketchPadHost) {
    const { canvas } = this;
    const options = { signal: this.listeners.signal, passive: false };
    canvas.addEventListener("pointerdown", (event) => this.press(event), options);
    canvas.addEventListener("pointermove", (event) => this.move(event), options);
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) canvas.addEventListener(type, (event) => this.lift(event), options);
    for (const type of ["touchstart", "touchmove", "touchend", "contextmenu", "dblclick"] as const) canvas.addEventListener(type, (event) => event.preventDefault(), options);
  }

  get hasInk(): boolean {
    return this.sketch.hasInk;
  }

  get canUndo(): boolean {
    return this.sketch.canUndo;
  }

  setOpen(open: boolean): void {
    if (open === this.open) return;
    this.open = open;
    this.canvas.toggleAttribute("data-open", open);
    if (!open) this.releaseStroke();
  }

  resize(side: number): void {
    const pixels = Math.round(side);
    if (pixels <= 0 || this.canvas.width === pixels) return;
    this.canvas.width = this.canvas.height = pixels;
    this.paint();
  }

  undo(): void {
    if (!this.open) return;
    this.sketch.undo();
    this.changed();
  }

  clear(): void {
    if (!this.open) return;
    const { strokes } = this.sketch;
    this.sketch.clear();
    if (strokes.length >= MANY_STROKES) this.host.onMuchErased();
    this.changed();
  }

  reset(): void {
    this.sketch.reset();
    this.releaseStroke();
    this.erased = 0;
    this.usedColor = null;
    this.changed();
  }

  picture(): Picture {
    return pictureOf((canvas) => this.paintOn(canvas), this.host.texts?.().pictureTooBig);
  }

  dispose(): void {
    this.releaseStroke();
    this.listeners.abort();
  }

  private spot({ clientX, clientY }: { clientX: number; clientY: number }): Point {
    const { left, top, width, height } = this.canvas.getBoundingClientRect();
    return { x: ((clientX - left) / width) * PAPER, y: ((clientY - top) / height) * PAPER };
  }

  private press(event: PointerEvent): void {
    event.preventDefault();
    if (!this.open || this.active || event.button !== 0) return;
    this.canvas.setPointerCapture(event.pointerId);
    const isFirst = !this.sketch.canUndo;
    const touch = event.pointerType === "touch";
    this.active = { id: event.pointerId, stroke: this.sketch.begin(this.pen, this.spot(event)), touch };
    if (touch) this.host.onTouchStroke(true);
    if (!this.pen.erasing) {
      if (this.usedColor !== null && this.usedColor !== this.pen.color) this.host.onColorChange();
      this.usedColor = this.pen.color;
    }
    if (isFirst) this.host.onFirstStroke();
    this.changed();
  }

  private move(event: PointerEvent): void {
    if (this.active?.id !== event.pointerId) return;
    event.preventDefault();
    const { points } = this.active.stroke;
    const events = event.getCoalescedEvents?.() ?? [];
    for (const part of events.length ? events : [event]) {
      const spot = this.spot(part);
      const last = points.at(-1)!;
      if (Math.hypot(spot.x - last.x, spot.y - last.y) >= LEAST_STEP) points.push(spot);
    }
    this.changed();
  }

  private lift(event: PointerEvent): void {
    if (this.active?.id !== event.pointerId) return;
    const { stroke } = this.active;
    this.releaseStroke();
    if (!stroke.erasing) return;
    this.erased += pathLength(stroke.points);
    if (this.erased < MUCH_ERASED) return;
    this.erased = 0;
    this.host.onMuchErased();
  }

  private releaseStroke(): void {
    const touch = this.active?.touch;
    this.active = null;
    if (touch) this.host.onTouchStroke(false);
  }

  private changed(): void {
    this.paint();
    this.host.onSketch();
  }

  private paint(): void {
    this.paintOn(this.canvas);
  }

  private paintOn(canvas: HTMLCanvasElement): void {
    const context = canvas.getContext("2d");
    if (!context) return;
    clearPaper(context, canvas.width);
    for (const { points, color, width } of this.sketch.strokes) paintPath(context, midpointPath(points), color, width);
  }
}
