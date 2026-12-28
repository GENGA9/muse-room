// @ts-nocheck
import { createElement } from "../../desktop/dom";

export function setText(element: HTMLElement, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}

export function showText(element: HTMLElement, text: string): void {
  setText(element, text);
  element.hidden = text === "";
}

export function button(textContent: string, className: string, onPress: () => void): HTMLButtonElement {
  const element = createElement("button", { type: "button", className, textContent });
  element.addEventListener("click", onPress);
  return element;
}

export function group(className: string, ...children: HTMLElement[]): HTMLDivElement {
  const element = createElement("div", { className });
  element.append(...children);
  return element;
}
