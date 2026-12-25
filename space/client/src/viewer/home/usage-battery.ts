// @ts-nocheck
import { createElement } from "../desktop/dom";
import "./usage-battery.css";

export const CELL_COUNT = 10;
const CELL_SHARE = 100 / CELL_COUNT;

export type BatteryTone = "full" | "low" | "critical";

export function cellFills(percent: number): number[] {
  const bounded = Math.min(100, Math.max(0, percent));
  return Array.from({ length: CELL_COUNT }, (_, index) =>
    Math.round(Math.min(1, Math.max(0, (bounded - index * CELL_SHARE) / CELL_SHARE)) * 1000) / 1000);
}

export function batteryTone(remaining: number): BatteryTone {
  if (remaining < 10) return "critical";
  return remaining < 20 ? "low" : "full";
}

export function toneWarning(remaining: number): string {
  return { full: "", low: "20% 아래로 남았어요", critical: "10% 아래예요. 아껴 쓰세요" }[batteryTone(remaining)];
}

export class Battery {
  readonly element = createElement("span", { className: "battery" });
  private readonly cells = Array.from({ length: CELL_COUNT }, () => createElement("i"));

  constructor(options: { vertical?: boolean; size?: "small" | "large" | "day" } = {}) {
    this.element.classList.toggle("vertical", options.vertical ?? false);
    this.element.dataset.size = options.size ?? "small";
    const body = createElement("span", { className: "battery-body" });
    this.cells.forEach((cell, index) => {
      cell.style.setProperty("--order", String(index));
      cell.append(createElement("b"));
    });
    body.append(...this.cells);
    this.element.append(body, createElement("span", { className: "battery-nub" }));
  }

  set(percent: number, { label, tone }: { label?: string; tone?: BatteryTone } = {}): void {
    cellFills(percent).forEach((fill, index) => this.cells[index].style.setProperty("--fill", `${fill * 100}%`));
    this.element.dataset.tone = tone ?? batteryTone(percent);
    if (label === undefined) {
      this.element.setAttribute("aria-hidden", "true");
    } else {
      this.element.setAttribute("role", "img");
      this.element.setAttribute("aria-label", label);
    }
  }

  replay(): void {
    this.element.classList.remove("charging");
    void this.element.offsetWidth;
    this.element.classList.add("charging");
  }
}
