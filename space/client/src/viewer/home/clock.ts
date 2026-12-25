// @ts-nocheck
import { createElement } from "../desktop/dom";
import { formatDate, formatTime } from "./time-format";

const MINUTE_MS = 60_000;

export function startClock(element: HTMLTimeElement): void {
  const time = createElement("b");
  const date = createElement("span");
  element.append(time, date);
  const tick = () => {
    const now = new Date();
    time.textContent = formatTime(now);
    date.textContent = formatDate(now);
    element.dateTime = now.toISOString();
    window.setTimeout(tick, MINUTE_MS - (now.getTime() % MINUTE_MS) + 20);
  };
  tick();
  document.addEventListener("visibilitychange", () => {
    time.textContent = formatTime(new Date());
    date.textContent = formatDate(new Date());
  });
}
