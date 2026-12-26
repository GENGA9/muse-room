// @ts-nocheck
import { createElement } from "../desktop/dom";
import type { ExpressionName } from "../expressions";
import type { PictureRect } from "./clip-manifest";
import type { Placement } from "./cover-geometry";
import type { FaceLayer, MaidFigure } from "./maid-picture";
import { faceOfClip, faceOfExpression, type MaidScene } from "./maid-set";
import type { Wish } from "./reactions";

const FADE_MS = 220;
const ACT_MS = 3000;
const ACT_AFTER_HOLD_MS = 1200;
const LONGEST_ACT_MS = 12_000;
const SPEECH_CHECK_MS = 200;
const LONGEST_FACE_WAIT_MS = 4000;
const BLINK_MS = 130;
const BLINK_GAP_MS = { shortest: 2500, longest: 6000 };
const MOUTH_MS = { shortest: 90, longest: 170 };
const FIRST_READS: readonly MaidScene[] = ["blink", "talk", "smile"];

type Timer = ReturnType<typeof setTimeout> | undefined;

function between({ shortest, longest }: { shortest: number; longest: number }): number {
  return shortest + Math.random() * (longest - shortest);
}

function placeIn(element: HTMLElement, { x, y, w, h }: PictureRect): void {
  Object.assign(element.style, { left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` });
}

export class MaidActor {
  private readonly element = createElement("div", { className: "maid-figure" });
  private readonly breath = createElement("div", { className: "maid-breath" });
  private readonly faces = createElement("div", { className: "maid-faces" });
  private readonly mouth = createElement("div", { className: "maid-mouth", hidden: true });
  private wish: Wish = { id: 0, clip: "idle", once: false };
  private actingId: number | null = null;
  private heldId: number | null = null;
  private expression: MaidScene = "normal";
  private shown: MaidScene = "normal";
  private wanted: MaidScene = "normal";
  private speaking = false;
  private actTimer: Timer;
  private blinkTimer: Timer;
  private mouthTimer: Timer;
  private disposed = false;

  constructor(
    layer: HTMLElement,
    readonly figure: MaidFigure,
    private readonly moves: boolean,
    private readonly onWishEnded: (id: number) => void,
  ) {
    const { entry, room, body } = figure;
    this.element.dataset.maid = entry.id;
    this.element.dataset.face = "normal";
    room.className = "maid-room";
    body.canvas.className = "maid-body";
    placeIn(body.canvas, body.box);
    this.breath.toggleAttribute("data-moves", moves);
    this.breath.style.transformOrigin = `${(body.box.x + body.box.w / 2) * 100}% ${(body.box.y + body.box.h) * 100}%`;
    this.breath.append(body.canvas, this.faces, this.mouth);
    this.element.append(room, this.breath);
    layer.append(this.element);
    void this.readAhead();
    this.planBlink();
  }

  place({ left, top, width, height }: Placement): void {
    Object.assign(this.element.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
  }

  react(wish: Wish): void {
    this.wish = wish;
    if (!wish.once) {
      this.stopAct();
      this.heldId = wish.id > 0 ? wish.id : null;
      this.showFace();
      return;
    }
    if (this.actingId === wish.id) return;
    this.stopAct();
    const scene = faceOfClip(wish.clip);
    if (!scene) return this.onWishEnded(wish.id);
    this.actingId = wish.id;
    const length = this.heldId === wish.id ? ACT_AFTER_HOLD_MS : ACT_MS;
    this.heldId = null;
    this.showFace();
    let started = false;
    const start = () => {
      if (started || this.actingId !== wish.id) return;
      started = true;
      clearTimeout(this.actTimer);
      this.endAct(wish.id, Date.now(), length);
    };
    this.actTimer = setTimeout(start, LONGEST_FACE_WAIT_MS);
    if (this.figure.ready(scene)) start();
    else void this.figure.layer(scene).then(start);
  }

  express(expression: ExpressionName): void {
    this.expression = faceOfExpression(expression);
    this.showFace();
  }

  speak(on: boolean): void {
    if (this.speaking === on) return;
    this.speaking = on;
    clearTimeout(this.mouthTimer);
    this.mouth.hidden = true;
    if (on && this.moves) this.moveMouth();
  }

  dispose(): void {
    this.disposed = true;
    this.stopAct();
    clearTimeout(this.blinkTimer);
    clearTimeout(this.mouthTimer);
    this.element.remove();
  }

  private async readAhead(): Promise<void> {
    for (const scene of FIRST_READS) {
      if (this.disposed) return;
      await this.figure.layer(scene);
    }
  }

  private stopAct(): void {
    clearTimeout(this.actTimer);
    this.actingId = null;
  }

  private endAct(id: number, since: number, length: number): void {
    const wait = (ms: number) => {
      this.actTimer = setTimeout(() => {
        const lasted = Date.now() - since;
        if (this.speaking && lasted < LONGEST_ACT_MS) return wait(SPEECH_CHECK_MS);
        this.stopAct();
        this.onWishEnded(id);
      }, ms);
    };
    wait(length);
  }

  private showFace(): void {
    const scene = faceOfClip(this.wish.clip) ?? this.expression;
    this.wanted = scene;
    if (scene === "normal") return this.draw(null);
    const layer = this.figure.ready(scene);
    if (layer) return this.draw(layer);
    void this.figure.layer(scene).then((read) => {
      if (!this.disposed && this.wanted === scene) this.draw(read);
    });
  }

  private draw(layer: FaceLayer | null): void {
    const scene = layer?.scene ?? "normal";
    if (scene === this.shown) return;
    this.shown = scene;
    this.element.dataset.face = scene;
    const previous = [...this.faces.children].filter((face) => face !== layer?.canvas);
    const leave = () => previous.forEach((face) => face.remove());
    for (const face of this.faces.children) face.getAnimations().forEach((animation) => animation.cancel());
    if (layer) {
      placeIn(layer.canvas, layer.box);
      layer.canvas.className = "maid-face";
      this.faces.append(layer.canvas);
    }
    if (!this.moves) return leave();
    const fade = (face: Element, frames: Keyframe[]) => face.animate(frames, { duration: FADE_MS, easing: "ease-out" }).finished;
    if (layer) void fade(layer.canvas, [{ opacity: 0 }, { opacity: 1 }]).then(leave, () => {});
    else for (const face of previous) void fade(face, [{ opacity: 1 }, { opacity: 0 }]).then(() => face.remove(), () => {});
  }

  private planBlink(): void {
    if (!this.moves || !this.figure.has("blink")) return;
    this.blinkTimer = setTimeout(() => void this.blink(), between(BLINK_GAP_MS));
  }

  private async blink(): Promise<void> {
    const layer = await this.figure.layer("blink");
    if (this.disposed) return;
    if (layer && this.shown === "normal" && this.faces.children.length === 0) {
      placeIn(layer.canvas, layer.box);
      layer.canvas.className = "maid-face";
      this.faces.append(layer.canvas);
      this.element.dataset.blink = "";
      await new Promise((resolve) => (this.blinkTimer = setTimeout(resolve, BLINK_MS)));
      delete this.element.dataset.blink;
      if (this.disposed) return;
      if (this.wanted !== "blink") layer.canvas.remove();
    }
    this.planBlink();
  }

  private moveMouth(): void {
    const layer = this.figure.ready("talk");
    if (layer) {
      if (layer.canvas.parentElement !== this.mouth) {
        placeIn(layer.canvas, layer.box);
        this.mouth.append(layer.canvas);
      }
      this.mouth.hidden = !this.mouth.hidden;
    } else void this.figure.layer("talk");
    this.mouthTimer = setTimeout(() => this.moveMouth(), between(MOUTH_MS));
  }
}
