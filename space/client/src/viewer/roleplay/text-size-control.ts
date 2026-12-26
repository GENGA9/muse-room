// @ts-nocheck
import { createElement } from "../desktop/dom";
import { getTextSize, onTextSizeChange, stepTextSize, TEXT_SIZES } from "../home/text-size";

export interface TextSizeControl {
  element: HTMLElement;
  connect(onChange: () => void): void;
  disconnect(): void;
}

export function createTextSizeControl(): TextSizeControl {
  const element = createElement("div", { className: "rp-text-size" });
  element.setAttribute("role", "group");
  element.setAttribute("aria-label", "글자 크기");
  const stepButton = (textContent: string, ariaLabel: string) =>
    createElement("button", { type: "button", className: "rp-icon-btn rp-text-size-btn", textContent, ariaLabel });
  const smaller = stepButton("가-", "가- 글자 작게");
  const larger = stepButton("가+", "가+ 글자 크게");
  const value = createElement("span", { className: "rp-text-size-value" });
  value.setAttribute("role", "status");
  element.append(createElement("span", { className: "rp-text-size-label", textContent: "글자 크기" }), smaller, value, larger);

  let stopListening: (() => void) | null = null;

  function sync(): void {
    const size = getTextSize();
    const focused = document.activeElement;
    value.textContent = `${size}%`;
    smaller.disabled = size === TEXT_SIZES[0].scale;
    larger.disabled = size === TEXT_SIZES.at(-1)?.scale;
    if (focused === smaller && smaller.disabled) larger.focus();
    if (focused === larger && larger.disabled) smaller.focus();
  }

  smaller.addEventListener("click", () => stepTextSize(-1));
  larger.addEventListener("click", () => stepTextSize(1));
  sync();

  return {
    element,
    connect(onChange) {
      stopListening?.();
      stopListening = onTextSizeChange(() => {
        sync();
        onChange();
      });
      sync();
    },
    disconnect() {
      stopListening?.();
      stopListening = null;
    },
  };
}
