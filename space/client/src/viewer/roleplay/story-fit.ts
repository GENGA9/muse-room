// @ts-nocheck
import { createElement } from "../desktop/dom";

const CHOICE_STEPS = ["roomy", "tight", "open", "slim", "bare"] as const;
const ENOUGH_CHOICES = { roomy: Infinity, tight: 3, open: 3, slim: 2, bare: 0 };
const UNLIMITED_HEIGHT = "100000px";

export type ChoiceStep = (typeof CHOICE_STEPS)[number];

export interface ChoiceSpace {
  needed: number;
  room: number;
  scrollRoom: number;
  unit: number;
  gap: number;
}

export interface ChoiceFit {
  step: ChoiceStep;
  scroll: { shown: number; height: number; unit: number; stride: number } | null;
}

export function settleChoices(count: number, measure: (step: ChoiceStep) => ChoiceSpace): ChoiceFit {
  const spaces: [ChoiceStep, ChoiceSpace][] = [];
  for (const step of CHOICE_STEPS) {
    const space = measure(step);
    if (space.needed <= space.room) return { step, scroll: null };
    spaces.push([step, space]);
  }
  for (const [step, { scrollRoom, unit, gap }] of spaces) {
    const stride = unit + gap;
    const whole = Math.min(count, Math.floor((scrollRoom + gap) / stride));
    if (whole < ENOUGH_CHOICES[step]) continue;
    const shown = Math.max(1, whole);
    return { step, scroll: { shown, height: shown * stride - gap, unit, stride } };
  }
  return { step: "roomy", scroll: null };
}

export interface ChoiceParts {
  story: HTMLElement;
  bar: HTMLElement;
  more: HTMLElement;
}

export function fitChoices({ story, bar, more }: ChoiceParts): number | null {
  const place = (step: ChoiceStep, scrolling: boolean) => {
    story.dataset.choicesFit = step;
    story.dataset.choicesScroll = String(scrolling);
    more.hidden = !scrolling;
  };
  place("roomy", false);
  const buttons = Array.from(bar.children) as HTMLElement[];
  if (bar.hidden || buttons.length === 0 || !bar.clientHeight) return null;
  bar.style.height = "";
  bar.style.setProperty("--rp-choice-height", "auto");

  const { paddingTop, paddingBottom, rowGap } = getComputedStyle(bar);
  const padding = parseFloat(paddingTop) + parseFloat(paddingBottom);
  const roomInBar = () => {
    bar.style.height = UNLIMITED_HEIGHT;
    const room = bar.clientHeight - padding;
    bar.style.height = "";
    return room;
  };
  const { step, scroll } = settleChoices(buttons.length, (candidate) => {
    place(candidate, false);
    const room = roomInBar();
    const heights = buttons.map((button) => Math.ceil(button.getBoundingClientRect().height));
    const gap = parseFloat(rowGap) || 0;
    const needed = heights.reduce((sum, height) => sum + height, gap * (heights.length - 1));
    place(candidate, true);
    return { needed, room, scrollRoom: roomInBar(), unit: Math.max(...heights), gap };
  });
  place(step, scroll !== null);
  if (!scroll) return null;
  bar.style.setProperty("--rp-choice-height", `${scroll.unit}px`);
  bar.style.height = `${scroll.height + padding}px`;
  return scroll.stride * scroll.shown;
}

export function fitPills(row: HTMLElement): void {
  const pills = (Array.from(row.children) as HTMLElement[]).filter((pill) => {
    if (!pill.classList.contains("rp-pill-rest")) return true;
    pill.remove();
    return false;
  });
  for (const pill of pills) pill.hidden = false;
  const overflows = () => row.scrollHeight > row.clientHeight + 1;
  if (row.hidden || !row.clientHeight || !overflows()) return;
  const rest = createElement("span", { className: `${pills[0]?.className ?? ""} rp-pill-rest` });
  row.append(rest);
  for (let left = pills.length - 1; left > 0; left -= 1) {
    pills[left]!.hidden = true;
    rest.textContent = `외 ${pills.length - left}개`;
    if (!overflows()) return;
  }
}
