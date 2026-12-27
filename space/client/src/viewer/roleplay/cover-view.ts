// @ts-nocheck
import { createElement } from "../desktop/dom";
import type { RoleplayArt } from "./art";
import type { WorldSummary } from "./contract";
import { resolveWorldCover, type WorldCoverArt } from "./cover";
import { createIcon } from "./icons";

export function createCoverElement(
  world: WorldSummary,
  art: RoleplayArt,
  className: string,
  extraArt?: WorldCoverArt | null,
): HTMLElement {
  const frame = createElement("div", { className });
  const resolved = resolveWorldCover(world, art, extraArt);
  if (resolved.kind === "image") {
    const behind = createElement("img", { className: "rp-cover-behind", src: resolved.src, alt: "" });
    behind.setAttribute("aria-hidden", "true");
    const img = createElement("img", { className: "rp-cover-img", src: resolved.src, alt: "" });
    behind.loading = "lazy";
    img.loading = "lazy";
    frame.append(behind, img);
    return frame;
  }
  if (resolved.kind === "composite") {
    frame.classList.add("rp-cover-composite");
    const bg = createElement("img", { className: "rp-cover-bg", src: resolved.background, alt: "" });
    const actor = createElement("img", { className: "rp-cover-actor", src: resolved.portrait, alt: "" });
    bg.loading = "lazy";
    actor.loading = "lazy";
    frame.append(bg, actor);
    return frame;
  }
  if (resolved.kind === "background") {
    frame.classList.add("rp-cover-scene");
    const bg = createElement("img", { className: "rp-cover-bg", src: resolved.background, alt: "" });
    bg.loading = "lazy";
    frame.append(bg);
    return frame;
  }
  if (resolved.kind === "portrait") {
    frame.classList.add("rp-cover-portrait");
    const actor = createElement("img", { className: "rp-cover-actor", src: resolved.portrait, alt: "" });
    actor.loading = "lazy";
    frame.append(actor);
    return frame;
  }
  frame.classList.add("rp-cover-fallback");
  const emblem = createElement("span", { className: "rp-cover-emblem" });
  emblem.append(createIcon("book"));
  const label = createElement("span", {
    className: "rp-cover-initial",
    textContent: resolved.title,
  });
  frame.append(emblem, label);
  return frame;
}
