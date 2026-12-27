// @ts-nocheck
import { createElement } from "../../desktop/dom";
import { clampBarPercent } from "../security";
import type { FactItem, GaugeItem } from "../contract";

export function text(className: string, textContent: string, tag: "span" | "p" | "small" | "b" = "span"): HTMLElement {
  return createElement(tag, { className, textContent });
}

export function emptyLine(textContent: string): HTMLElement {
  return text("pt-empty", textContent, "p");
}

export function rowList(rows: readonly HTMLElement[]): HTMLElement {
  const list = createElement("ul", { className: "pt-list" });
  list.append(...rows);
  return list;
}

export interface RowContent {
  main: string;
  side?: string | null;
  note?: string | null;
  lead?: HTMLElement;
}

export function row({ main, side, note, lead }: RowContent): HTMLElement {
  const item = createElement("li", { className: "pt-row" });
  const words = createElement("div", { className: "pt-row-words" });
  words.append(text("pt-row-main", main));
  if (note) words.append(text("pt-row-note", note, "small"));
  item.append(...(lead ? [lead] : []), words, ...(side ? [text("pt-row-side", side)] : []));
  return item;
}

export function gauge(item: GaugeItem): HTMLElement {
  const percent = clampBarPercent(item.value, item.min, item.max);
  const box = createElement("div", { className: "pt-gauge" });
  box.dataset.id = item.id;
  box.dataset.level = percent <= 25 ? "low" : percent <= 50 ? "middle" : "high";
  const track = createElement("span", { className: "pt-gauge-track" });
  track.setAttribute("role", "progressbar");
  track.setAttribute("aria-label", item.label);
  track.setAttribute("aria-valuemin", String(item.min));
  track.setAttribute("aria-valuemax", String(item.max));
  track.setAttribute("aria-valuenow", String(item.value));
  const fill = createElement("i", { className: "pt-gauge-fill" });
  fill.style.width = `${percent}%`;
  track.append(fill);
  box.append(text("pt-gauge-label", item.label), track, text("pt-gauge-value", String(item.value), "b"));
  return box;
}

export function factList(items: readonly FactItem[]): HTMLElement {
  const list = createElement("dl", { className: "pt-facts" });
  for (const item of items) {
    const pair = createElement("div", { className: "pt-fact" });
    pair.dataset.id = item.id;
    pair.append(createElement("dt", { textContent: item.label }), createElement("dd", { textContent: item.text }));
    list.append(pair);
  }
  return list;
}

export function dayLabel(day: number | null): string {
  return day === null ? "날짜 모름" : `${day}일차`;
}
