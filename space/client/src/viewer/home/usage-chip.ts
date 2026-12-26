// @ts-nocheck
import { createElement } from "../desktop/dom";
import { usageSpokenName, type UsageGlance } from "./status-panel";
import { Battery } from "./usage-battery";
import "./usage-chip.css";

export class UsageChip {
  private glance?: UsageGlance;
  private readonly views: ((glance: UsageGlance) => void)[] = [];

  constructor(private readonly openUsage: (button: HTMLButtonElement) => void) {}

  createButton(): HTMLButtonElement {
    const button = createElement("button", { type: "button", className: "usage-chip" });
    const battery = new Battery();
    const value = createElement("span", { className: "usage-chip-value" });
    button.append(battery.element, value);
    button.addEventListener("click", () => this.openUsage(button));

    const render = (glance: UsageGlance) => {
      const { remaining, reading, tone } = glance;
      button.dataset.reading = reading;
      button.dataset.tone = tone;
      value.textContent = glance.value;
      battery.element.hidden = remaining === null;
      if (remaining !== null) battery.set(remaining, { tone });
      button.setAttribute("aria-label", usageSpokenName(glance, ""));
    };
    this.views.push(render);
    if (this.glance) render(this.glance);
    return button;
  }

  show(glance: UsageGlance): void {
    this.glance = glance;
    for (const render of this.views) render(glance);
  }
}
