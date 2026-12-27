// @ts-nocheck
import { createElement } from "../desktop/dom";
import type { WorldSummary } from "./contract";

export function createWarningList(warnings: readonly string[], open: boolean): HTMLElement {
  const details = createElement("details", { className: "rp-warnings", open });
  const list = createElement("ul");
  list.append(...warnings.map((warning) => createElement("li", { textContent: warning })));
  details.append(createElement("summary", { textContent: `가져오면서 빼거나 바꾼 항목 ${warnings.length}건` }), list);
  return details;
}

export function appendAuthor(parent: HTMLElement, world: WorldSummary, className: string): void {
  const author = world.author?.trim();
  if (!author) return;
  parent.append(createElement("p", { className, textContent: author }));
}

export function appendAddedMark(parent: HTMLElement, world: WorldSummary): void {
  if (world.addedByUser) parent.append(createElement("span", { className: "rp-added-mark", textContent: "내가 추가한 카드" }));
}
