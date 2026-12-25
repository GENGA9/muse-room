// @ts-nocheck
import type { TouchSpot } from "./touch-areas";
import { SCENERY_AREA_CLASS } from "./scenery-layer";
import { TouchGestures, type GestureEvents, type PressPoint } from "./touch-gestures";
import { TouchLight } from "./touch-light";

const TRAIL_GAP_MS = 90;

export interface TouchInputHost extends GestureEvents {
  isOn(): boolean;
  spotAt(clientX: number, clientY: number): TouchSpot;
}

function untilShown(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
}

export function watchTouches(surface: HTMLElement, isStill: () => boolean, host: TouchInputHost): () => void {
  const light = new TouchLight(surface, isStill);
  let lightShown = Promise.resolve();
  let turn = 0;
  const gestures = new TouchGestures({
    onTap: (spot) => {
      const tapped = turn;
      void lightShown.then(() => {
        if (tapped === turn) host.onTap(spot);
      });
    },
    onHold: (spot) => host.onHold(spot),
    onRub: () => host.onRub(),
    onRubEnd: () => host.onRubEnd(),
  });
  const pointOf = ({ clientX: x, clientY: y }: PointerEvent): PressPoint => ({ x, y, spot: host.spotAt(x, y) });
  let pressing: number | null = null;
  let lastTrailAt = 0;
  const onSurface = ({ x, y }: PressPoint): [number, number] => {
    const origin = surface.getBoundingClientRect();
    return [x - origin.left, y - origin.top];
  };

  surface.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary || event.button !== 0 || !host.isOn()) return;
    const point = pointOf(event);
    if (point.spot === "around" && event.target instanceof Element && event.target.closest(`.${SCENERY_AREA_CLASS}`)) return;
    light.burst(...onSurface(point), point.spot !== "around");
    lightShown = untilShown();
    pressing = event.pointerId;
    surface.setPointerCapture(event.pointerId);
    gestures.press(point);
  });
  surface.addEventListener("pointermove", (event) => {
    const point = pointOf(event);
    if (event.pointerId !== pressing) {
      surface.style.cursor = host.isOn() && point.spot !== "around" ? "pointer" : "";
      return;
    }
    gestures.move(point);
    if (event.timeStamp - lastTrailAt < TRAIL_GAP_MS) return;
    lastTrailAt = event.timeStamp;
    light.trail(...onSurface(point));
  });
  surface.addEventListener("pointerup", (event) => {
    if (event.pointerId !== pressing) return;
    pressing = null;
    gestures.release();
  });
  const giveUp = () => {
    pressing = null;
    gestures.cancel();
  };
  for (const type of ["pointercancel", "lostpointercapture"] as const) {
    surface.addEventListener(type, (event) => {
      if (event.pointerId === pressing) giveUp();
    });
  }
  window.addEventListener("blur", giveUp);
  document.addEventListener("visibilitychange", giveUp);
  return () => {
    turn++;
    const pointer = pressing;
    giveUp();
    if (pointer !== null && surface.hasPointerCapture(pointer)) surface.releasePointerCapture(pointer);
    surface.style.cursor = "";
    light.clear();
  };
}
