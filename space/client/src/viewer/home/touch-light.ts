// @ts-nocheck
import { createElement } from "../desktop/dom";

const RIPPLE_MS = 900;
const SHARD_MS = 1100;
const STILL_MS = 450;
const MOST_LIGHTS = 80;
const BARELY_VISIBLE = "0.01";
const QUICK_THEN_SLOW = "cubic-bezier(0.08, 0.82, 0.17, 1)";
const SHARD_COLORS = ["#ffffff", "#cfe0ff", "#8db7ff", "#5f8dff"];

interface Glow {
  ripple: number;
  shards: number;
  reach: number;
}

const ON_CHARACTER: Glow = { ripple: 128, shards: 9, reach: 92 };
const AROUND: Glow = { ripple: 72, shards: 4, reach: 46 };

export class TouchLight {
  private readonly layer = createElement("div", { id: "touch-lights" });
  private warmupTimer: number | undefined;
  private readonly stillTimers = new Set<number>();

  constructor(
    surface: HTMLElement,
    private readonly isStill: () => boolean,
  ) {
    this.layer.setAttribute("aria-hidden", "true");
    surface.append(this.layer);
    this.drawOnceUnseen();
  }

  burst(x: number, y: number, onCharacter: boolean): void {
    this.layer.style.removeProperty("opacity");
    this.scatter(x, y, onCharacter);
  }

  clear(): void {
    window.clearTimeout(this.warmupTimer);
    for (const timer of this.stillTimers) window.clearTimeout(timer);
    this.stillTimers.clear();
    this.layer.style.removeProperty("opacity");
    this.layer.getAnimations({ subtree: true }).forEach((animation) => animation.cancel());
    this.layer.replaceChildren();
  }

  private scatter(x: number, y: number, onCharacter: boolean): void {
    const glow = onCharacter ? ON_CHARACTER : AROUND;
    if (this.isStill()) return this.mark(x, y);
    this.ripple(x, y, glow.ripple, 0);
    if (onCharacter) this.ripple(x, y, glow.ripple * 0.62, 90);
    const turn = Math.random() * Math.PI * 2;
    for (let index = 0; index < glow.shards; index++) {
      const angle = turn + ((index + Math.random() * 0.6) / glow.shards) * Math.PI * 2;
      this.shard(x, y, angle, glow.reach * (0.55 + Math.random() * 0.45));
    }
  }

  private drawOnceUnseen(): void {
    this.layer.style.opacity = BARELY_VISIBLE;
    const { clientWidth, clientHeight } = this.layer;
    this.scatter(clientWidth / 2, clientHeight / 2, true);
    this.warmupTimer = window.setTimeout(() => this.layer.style.removeProperty("opacity"), SHARD_MS * 1.2);
  }

  trail(x: number, y: number): void {
    if (this.isStill()) return;
    this.shard(x, y, -Math.PI / 2 + (Math.random() - 0.5) * 1.6, 26 + Math.random() * 18);
  }

  private ripple(x: number, y: number, size: number, delay: number): void {
    const ring = this.place("ripple", x, y, size);
    if (!ring) return;
    this.fade(ring, RIPPLE_MS, delay, [
      { transform: "translate(-50%, -50%) scale(0.22)", opacity: 1, easing: QUICK_THEN_SLOW },
      { transform: "translate(-50%, -50%) scale(1)", opacity: 0 },
    ]);
  }

  private shard(x: number, y: number, angle: number, reach: number): void {
    const size = 11 + Math.random() * 11;
    const shard = this.place("shard", x, y, size);
    if (!shard) return;
    shard.style.color = SHARD_COLORS[Math.floor(Math.random() * SHARD_COLORS.length)];
    const [dx, dy] = [Math.cos(angle) * reach, Math.sin(angle) * reach];
    const at = (part: number, sink: number) => `translate(-50%, -50%) translate(${dx * part}px, ${dy * part + sink}px)`;
    this.fade(shard, SHARD_MS * (0.8 + Math.random() * 0.4), 0, [
      { transform: `${at(0.15, 0)} scale(0.5) rotate(0deg)`, opacity: 1, easing: QUICK_THEN_SLOW },
      { transform: `${at(0.92, 0)} scale(1) rotate(50deg)`, opacity: 0.95, offset: 0.35, easing: "ease-in-out" },
      { transform: `${at(1, 12)} scale(0.35) rotate(90deg)`, opacity: 0 },
    ]);
  }

  private mark(x: number, y: number): void {
    const ring = this.place("ripple", x, y, 44);
    if (!ring) return;
    const timer = window.setTimeout(() => {
      ring.remove();
      this.stillTimers.delete(timer);
    }, STILL_MS);
    this.stillTimers.add(timer);
  }

  private place(className: string, x: number, y: number, size: number): HTMLElement | null {
    if (this.layer.childElementCount >= MOST_LIGHTS) return null;
    const light = createElement("i", { className });
    Object.assign(light.style, { left: `${x}px`, top: `${y}px`, width: `${size}px`, height: `${size}px` });
    this.layer.append(light);
    return light;
  }

  private fade(light: HTMLElement, duration: number, delay: number, frames: Keyframe[]): void {
    const animation = light.animate(frames, { duration, delay, fill: "backwards" });
    animation.finished.then(
      () => light.remove(),
      () => light.remove(),
    );
  }
}
