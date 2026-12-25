// @ts-nocheck
import { createElement } from "../desktop/dom";
import type { Scenery } from "./clip-manifest";
import { type Placement, projectHitArea } from "./cover-geometry";

export interface SceneryHost {
  isTouchable(clientX: number, clientY: number): boolean;
  canOpen(appId: string): boolean;
  open(appId: string): void;
}

export const SCENERY_AREA_CLASS = "scenery-area";

export class SceneryLayer {
  private groups: { element: HTMLElement; scenery: Scenery; areas: HTMLElement[] }[] = [];

  constructor(
    private readonly insertBefore: HTMLElement,
    private readonly host: SceneryHost,
  ) {}

  show(sceneries: readonly Scenery[]): void {
    this.clear();
    this.groups = sceneries.filter(({ opens }) => this.host.canOpen(opens)).map((scenery) => {
      const element = createElement("div", { className: "scenery" });
      element.dataset.scenery = scenery.id;
      const areas = scenery.areas.map((_, index) => this.createArea(scenery, index === 0));
      element.append(...areas);
      this.insertBefore.before(element);
      return { element, scenery, areas };
    });
  }

  place(placed: Placement): void {
    for (const { scenery, areas } of this.groups) {
      scenery.areas.forEach((area, index) => {
        const { left, top, width, height } = projectHitArea(area, placed);
        Object.assign(areas[index].style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
      });
    }
  }

  clear(): void {
    for (const { element } of this.groups) element.remove();
    this.groups = [];
  }

  private createArea({ label, opens }: Scenery, leading: boolean): HTMLElement {
    const area = createElement("button", { type: "button", className: SCENERY_AREA_CLASS });
    if (leading) {
      area.ariaLabel = label;
      area.dataset.label = label;
    } else {
      area.tabIndex = -1;
      area.setAttribute("aria-hidden", "true");
    }
    area.addEventListener("click", (event) => {
      if (event.detail > 0 && this.host.isTouchable(event.clientX, event.clientY)) return;
      this.host.open(opens);
    });
    return area;
  }
}
