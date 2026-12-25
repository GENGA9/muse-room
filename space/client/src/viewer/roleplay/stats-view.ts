// @ts-nocheck
import { createElement } from "../desktop/dom";
import type { Stat, StatDisplay, StatItem } from "./contract";
import { formatListItem, formatStatValue } from "./format-value";
import { clampBarPercent } from "./security";

const BAR_CELLS = 10;
const CELL_SHARE = 100 / BAR_CELLS;
const SUMMARY_LIMIT = 3;
const TALLY_GROUP = 5;
const TALLY_LIMIT = 100;
const FULL_SCORE = 100;
const WARNING_SCORE = 90;

export interface DetailFold {
  open: boolean;
  onToggle(open: boolean): void;
}

export function primaryStats(stats: readonly Stat[]): Stat[] {
  if (stats.some((stat) => stat.tier !== undefined)) return stats.filter((stat) => stat.tier === "primary");
  return ["bar", "number", "text"]
    .flatMap((kind) => stats.filter((stat) => stat.kind === kind))
    .slice(0, SUMMARY_LIMIT);
}

export function statValueText(stat: Stat): string {
  if (stat.displayValue !== undefined) return stat.displayValue;
  if (stat.kind === "bar") return stat.max !== null ? `${numberOf(stat)} / ${stat.max}` : String(numberOf(stat));
  if (stat.kind === "flag") return stat.value ? "켜짐" : "꺼짐";
  if (Array.isArray(stat.value)) return `${stat.value.length}개`;
  return formatStatValue(String(stat.value), stat.kind);
}

export function summarizeStats(stats: readonly Stat[]): { label: string; value: string }[] {
  return primaryStats(stats).map((stat) => ({ label: stat.name, value: statValueText(stat) }));
}

export function checklistTotals(items: readonly StatItem[]): { done: number; total: number; average: number | null } {
  const scored = items.filter((item) => !item.pending);
  const scores = scored.flatMap((item) => (typeof item.score === "number" ? [item.score] : []));
  const average = scores.length ? Math.round((scores.reduce((sum, score) => sum + score, 0) / scores.length) * 10) / 10 : null;
  return { done: scored.length, total: items.length, average };
}

export function logLine(item: StatItem): string {
  return [
    typeof item.day === "number" ? `${item.day}일차` : null,
    typeof item.score === "number" ? `${item.score}점` : null,
    item.text,
  ]
    .filter((part) => part !== null)
    .join(" · ");
}

function numberOf(stat: Stat): number {
  return typeof stat.value === "number" ? stat.value : Number(stat.value) || 0;
}

function displayOf(stat: Stat): StatDisplay {
  if (stat.display) return stat.display;
  if (stat.kind === "bar") return "bar";
  return stat.kind === "number" || stat.kind === "flag" ? "badge" : "text";
}

function createSegmentedBar(percent: number, ariaLabel: string): HTMLElement {
  const bar = createElement("div", { className: "rp-bar" });
  bar.setAttribute("role", "progressbar");
  bar.setAttribute("aria-label", ariaLabel);
  bar.setAttribute("aria-valuemin", "0");
  bar.setAttribute("aria-valuemax", "100");
  bar.setAttribute("aria-valuenow", String(Math.round(percent)));

  const body = createElement("div", { className: "rp-bar-body" });
  for (let i = 0; i < BAR_CELLS; i += 1) {
    const fill = Math.min(1, Math.max(0, (percent - i * CELL_SHARE) / CELL_SHARE));
    const cell = createElement("i", { className: "rp-bar-cell" });
    const inner = createElement("b", { className: "rp-bar-fill" });
    inner.style.width = `${Math.round(fill * 1000) / 10}%`;
    cell.append(inner);
    body.append(cell);
  }
  const nub = createElement("span", { className: "rp-bar-nub" });
  bar.append(body, nub);
  return bar;
}

function statHead(name: string, ...values: HTMLElement[]): HTMLElement {
  const head = createElement("div", { className: "rp-stat-head" });
  head.append(createElement("span", { className: "rp-stat-name", textContent: name }), ...values);
  return head;
}

function chipList(entries: readonly string[]): HTMLElement {
  const list = createElement("div", { className: "rp-chip-list" });
  if (entries.length === 0) {
    list.append(createElement("span", { className: "rp-chip-empty", textContent: "없음" }));
  }
  for (const entry of entries) {
    list.append(createElement("span", { className: "rp-chip", textContent: formatListItem(String(entry)) }));
  }
  return list;
}

function renderChecklistRow(item: StatItem): HTMLElement {
  const row = createElement("li", { className: "rp-check-row" });
  row.dataset.pending = String(item.pending === true);
  const score = item.pending ? "대기" : typeof item.score === "number" ? String(item.score) : "";
  if (!item.pending && typeof item.score === "number") {
    if (item.score >= FULL_SCORE) row.dataset.grade = "full";
    else if (item.score < WARNING_SCORE) row.dataset.grade = "low";
  }
  const body = createElement("div", { className: "rp-check-body" });
  body.append(createElement("span", { className: "rp-check-text", textContent: item.text }));
  if (item.note) body.append(createElement("small", { className: "rp-check-note", textContent: item.note }));
  row.append(
    createElement("span", { className: "rp-check-mark", textContent: item.pending ? "○" : "✓" }),
    body,
    createElement("span", { className: "rp-check-score", textContent: score }),
  );
  return row;
}

function renderChecklist(stat: Stat, items: readonly StatItem[]): HTMLElement[] {
  const { done, total, average } = checklistTotals(items);
  const totals = `완료 ${done}/${total}${average === null ? "" : ` · 평균 ${average}`}`;
  const list = createElement("ul", { className: "rp-check-list" });
  list.append(...items.map(renderChecklistRow));
  return [statHead(stat.name, createElement("small", { className: "rp-stat-count", textContent: totals })), list];
}

function renderLog(stat: Stat, items: readonly StatItem[]): HTMLElement[] {
  const list = createElement("ul", { className: "rp-log-list" });
  list.append(...[...items].reverse().map((item) => createElement("li", { className: "rp-log-row", textContent: logLine(item) })));
  return [statHead(stat.name, createElement("small", { className: "rp-stat-count", textContent: statValueText(stat) })), list];
}

function renderTally(stat: Stat, tally: NonNullable<Stat["tally"]>): HTMLElement[] {
  const marks = createElement("div", { className: "rp-tally" });
  marks.setAttribute("role", "img");
  marks.setAttribute("aria-label", `${tally.label} ${tally.count}회`);
  const count = Math.max(0, Math.min(TALLY_LIMIT, Math.floor(tally.count)));
  for (let drawn = 0; drawn < count; drawn += TALLY_GROUP) {
    const group = createElement("span", { className: "rp-tally-group" });
    for (let stroke = 0; stroke < Math.min(TALLY_GROUP, count - drawn); stroke += 1) group.append(createElement("i"));
    marks.append(group);
  }
  if (count === 0) marks.append(createElement("span", { className: "rp-chip-empty", textContent: "없음" }));
  const parts = [statHead(stat.name, createElement("strong", { className: "rp-stat-num", textContent: statValueText(stat) }))];
  if (tally.label && tally.label !== stat.name) {
    parts.push(createElement("span", { className: "rp-tally-label", textContent: tally.label }));
  }
  return [...parts, marks];
}

function statBody(stat: Stat): HTMLElement[] {
  const display = displayOf(stat);
  if (display === "checklist" && stat.items) return renderChecklist(stat, stat.items);
  if (display === "log" && stat.items) return renderLog(stat, stat.items);
  if (display === "tally" && stat.tally) return renderTally(stat, stat.tally);
  if (Array.isArray(stat.value)) {
    const count = createElement("small", { className: "rp-stat-count", textContent: `${stat.value.length}개` });
    return [statHead(stat.name, count), chipList(stat.value)];
  }
  if (display === "bar" && stat.kind === "bar") {
    const text = statValueText(stat);
    const percent = clampBarPercent(numberOf(stat), stat.min, stat.max);
    return [
      statHead(stat.name, createElement("strong", { className: "rp-stat-value", textContent: text })),
      createSegmentedBar(percent, `${stat.name} ${text}`),
    ];
  }
  if (display === "badge") {
    const badge = createElement("strong", { className: "rp-badge", textContent: statValueText(stat) });
    if (stat.kind === "flag") badge.dataset.active = String(Boolean(stat.value));
    return [statHead(stat.name, badge)];
  }
  return [statHead(stat.name, createElement("span", { className: "rp-stat-text-val", textContent: statValueText(stat) }))];
}

function renderStatItem(stat: Stat): HTMLElement {
  const item = createElement("div", { className: "rp-stat" });
  item.dataset.display = displayOf(stat);
  item.append(...statBody(stat));
  return item;
}

function renderGroups(stats: readonly Stat[]): HTMLElement[] {
  const groups = new Map<string, Stat[]>();
  for (const stat of stats) {
    const key = stat.group?.trim() || "";
    const bucket = groups.get(key);
    if (bucket) bucket.push(stat);
    else groups.set(key, [stat]);
  }
  return [...groups].map(([groupName, items]) => {
    const section = createElement("section", { className: "rp-stat-group" });
    if (groupName) section.append(createElement("h4", { className: "rp-stat-group-title", textContent: groupName }));
    const body = createElement("div", { className: "rp-stat-group-body" });
    body.append(...items.map(renderStatItem));
    section.append(body);
    return section;
  });
}

export function renderStatusPanel(container: HTMLElement, stats: readonly Stat[], fold: DetailFold): void {
  if (stats.length === 0) {
    container.replaceChildren(createElement("p", { className: "rp-empty-inline", textContent: "표시할 상태가 없어요." }));
    return;
  }
  if (!stats.some((stat) => stat.tier !== undefined)) {
    container.replaceChildren(...renderGroups(stats));
    return;
  }
  const primary = stats.filter((stat) => stat.tier === "primary");
  const detail = stats.filter((stat) => stat.tier !== "primary");
  const sections = renderGroups(primary);
  if (detail.length > 0) {
    const details = createElement("details", { className: "rp-detail", open: fold.open });
    details.append(createElement("summary", { textContent: `자세히 (${detail.length})` }), ...renderGroups(detail));
    details.addEventListener("toggle", () => fold.onToggle(details.open));
    sections.push(details);
  }
  container.replaceChildren(...sections);
}
