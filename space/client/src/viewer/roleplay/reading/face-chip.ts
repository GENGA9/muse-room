// @ts-nocheck
import { createElement } from "../../desktop/dom";
import type { RoleplayArt } from "../art";
import { faceFocusOf } from "./face-focus";

export interface FaceSubject {
  name: string;
  portraits: readonly (string | null | undefined)[];
}

function placeFace(image: HTMLImageElement, portraitId: string): void {
  const { faceX, faceY, width } = faceFocusOf(portraitId);
  image.style.width = `${10_000 / width}%`;
  image.style.transform = `translate(${width / 2 - faceX}%, ${-faceY}%)`;
}

export function createFaceChip(art: RoleplayArt, { name, portraits }: FaceSubject, className = ""): HTMLElement {
  const chip = createElement("span", { className: `rd-face ${className}`.trim() });
  chip.setAttribute("aria-hidden", "true");
  const known = [...new Set(portraits)].flatMap((id) => {
    const url = art.portrait(id);
    return id && url ? [{ id, url }] : [];
  });
  const showInitial = () => {
    chip.dataset.empty = "true";
    chip.replaceChildren(createElement("b", { textContent: Array.from(name.trim())[0] ?? "?" }));
  };
  const show = (index: number): void => {
    const candidate = known[index];
    if (!candidate) return showInitial();
    const image = createElement("img", { className: "rd-face-image", alt: "", loading: "lazy", decoding: "async" });
    placeFace(image, candidate.id);
    image.addEventListener("error", () => show(index + 1));
    image.src = candidate.url;
    chip.replaceChildren(image);
  };
  show(0);
  return chip;
}
