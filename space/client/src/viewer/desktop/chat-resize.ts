// @ts-nocheck
import type { DesktopBridge } from "./bridge";
import { createElement } from "./dom";

const RESIZING_CLASS = "resizing-chat";

export const isResizingChat = (): boolean => document.documentElement.classList.contains(RESIZING_CLASS);

export function createResizeHandle(bridge: DesktopBridge): HTMLElement {
  const handle = createElement("div", { id: "chat-resize", title: "대화창 크기 조절" });
  let drag: { pointerId: number; x: number; y: number; dx: number; dy: number } | null = null;

  const follow = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.pointerId) return false;
    drag.dx = event.screenX - drag.x;
    drag.dy = event.screenY - drag.y;
    return true;
  };

  const end = () => {
    if (!drag) return;
    const { dx, dy } = drag;
    drag = null;
    document.documentElement.classList.remove(RESIZING_CLASS);
    bridge.resizeChat({ phase: "end", dx, dy });
  };

  handle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || drag) return;
    event.preventDefault();
    drag = { pointerId: event.pointerId, x: event.screenX, y: event.screenY, dx: 0, dy: 0 };
    handle.setPointerCapture(event.pointerId);
    document.documentElement.classList.add(RESIZING_CLASS);
    bridge.resizeChat({ phase: "start" });
  });
  handle.addEventListener("pointermove", (event) => {
    if (follow(event)) bridge.resizeChat({ phase: "move", dx: drag!.dx, dy: drag!.dy });
  });
  handle.addEventListener("pointerup", (event) => {
    if (follow(event)) end();
  });
  handle.addEventListener("pointercancel", end);
  handle.addEventListener("lostpointercapture", end);
  window.addEventListener("blur", end);
  return handle;
}
