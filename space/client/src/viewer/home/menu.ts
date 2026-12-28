// @ts-nocheck
import { createElement } from "../desktop/dom";
import { icon, type IconName } from "./icons";

export interface MenuItem {
  id: string;
  title: string;
  icon: IconName | Element;
  order?: number;
  disabled?: boolean;
  note?: string;
}

export interface MenuSpace {
  count: number;
  height: number;
  extra: number;
  gem: number;
  minGem: number;
  gap: number;
  minGap: number;
}

export interface MenuFit {
  rows: number;
  gem: number;
  gap: number;
}

const BADGE_LIMIT = 99;

export const badgeText = (count: number): string => (count > BADGE_LIMIT ? `${BADGE_LIMIT}+` : String(count));
const PREFERRED_COLUMNS = 2;
const FULL_GEM_REM = 3.7;
const FULL_GAP_REM = 0.55;
const MIN_GAP_REM = 0.2;
const MIN_GEM_PX = 44;
const ROUNDING_SLACK = 0.01;

export function fitMenu({ count, height, extra, gem, minGem, gap, minGap }: MenuSpace): MenuFit {
  const wanted = Math.ceil(count / PREFERRED_COLUMNS);
  let size = gem;
  let space = gap;
  if (wanted * (gem + extra) + (wanted - 1) * gap > height) {
    if (wanted > 1) space = Math.min(gap, Math.max(minGap, (height - wanted * (gem + extra)) / (wanted - 1)));
    size = Math.min(gem, Math.max(minGem, Math.floor((height - (wanted - 1) * space) / wanted - extra)));
  }
  const capacity = Math.max(1, Math.floor((height + space + ROUNDING_SLACK) / (size + extra + space)));
  const columns = Math.max(1, Math.ceil(count / capacity));
  return { rows: Math.max(1, Math.ceil(count / columns)), gem: size, gap: space };
}

export class HomeMenu {
  private readonly buttons = new Map<string, HTMLButtonElement>();
  private readonly badges = new Map<string, HTMLElement>();
  private readonly order = new Map<string, number>();
  private readonly resized = new ResizeObserver(() => this.fit());

  constructor(private readonly element: HTMLElement, items: MenuItem[], private readonly onChoose: (id: string) => void) {
    this.resized.observe(element);
    items.forEach((item) => this.register(item));
  }

  register(item: MenuItem): void {
    const button = createElement("button", { type: "button", disabled: Boolean(item.disabled) });
    button.dataset.menu = item.id;
    button.title = item.note ? `${item.title} (${item.note})` : item.title;
    if (item.disabled) button.setAttribute("aria-disabled", "true");
    const gem = createElement("span", { className: "gem" });
    if (typeof item.icon === "string") gem.innerHTML = icon(item.icon);
    else gem.append(item.icon);
    const badge = createElement("em", { hidden: true });
    button.append(gem, createElement("span", { className: "menu-label", textContent: item.title }), badge);
    if (item.note) button.append(createElement("small", { className: "menu-note", textContent: item.note }));
    if (!item.disabled) button.addEventListener("click", () => this.onChoose(item.id));
    const rank = item.order ?? 0;
    const following = Array.from(this.element.children).find((child) => {
      const id = (child as HTMLButtonElement).dataset.menu;
      if (!id) return false;
      const order = this.order.get(id);
      return (order ?? 0) > rank || (order === rank && item.order !== undefined && id.localeCompare(item.id) > 0);
    });
    this.buttons.set(item.id, button);
    this.badges.set(item.id, badge);
    if (item.order !== undefined) this.order.set(item.id, item.order);
    this.element.insertBefore(button, following ?? null);
    this.resized.observe(button);
    this.fit();
  }

  showOpen(openIds: ReadonlySet<string>): void {
    for (const [id, button] of this.buttons) button.setAttribute("aria-expanded", String(openIds.has(id)));
  }

  showCount(id: string, count: number): void {
    const badge = this.badges.get(id);
    if (!badge) return;
    badge.hidden = count === 0;
    badge.textContent = badgeText(count);
  }

  buttonFor(id: string): HTMLButtonElement | null {
    return this.buttons.get(id) ?? null;
  }

  private fit(): void {
    const button = this.element.querySelector<HTMLButtonElement>("button");
    const gem = button?.querySelector<HTMLElement>(".gem");
    const height = this.element.clientHeight;
    if (!button || !gem || !height || !button.offsetHeight) return;
    if (getComputedStyle(this.element).gridAutoFlow.startsWith("row")) {
      for (const property of ["--menu-rows", "--menu-gem", "--menu-gap"]) this.element.style.removeProperty(property);
      return;
    }
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const fit = fitMenu({
      count: this.buttons.size,
      height,
      extra: button.offsetHeight - gem.offsetHeight,
      gem: FULL_GEM_REM * rem,
      minGem: MIN_GEM_PX,
      gap: FULL_GAP_REM * rem,
      minGap: MIN_GAP_REM * rem,
    });
    this.element.style.setProperty("--menu-rows", String(fit.rows));
    this.element.style.setProperty("--menu-gem", `${fit.gem}px`);
    this.element.style.setProperty("--menu-gap", `${fit.gap}px`);
  }
}
