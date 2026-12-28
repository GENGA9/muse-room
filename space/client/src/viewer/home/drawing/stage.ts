// @ts-nocheck
import { createElement } from "../../desktop/dom";
import { Bust, type BustSource } from "./bust";
import { SceneArt, type PictureShelf } from "./scene-art";
import type { SceneFiles, SceneName } from "./scenes";

export interface StageHost {
  bust(): BustSource;
  files(): SceneFiles | null;
  shelf: PictureShelf;
}

export class Stage {
  readonly element = createElement("section", { className: "drawing-stage", hidden: true });
  readonly bust: Bust;
  private readonly art: SceneArt;
  private content: HTMLElement | null = null;

  constructor(host: StageHost) {
    this.bust = new Bust(host.bust);
    this.art = new SceneArt({
      files: host.files,
      shelf: host.shelf,
      onChange: (picture) => {
        this.element.dataset.art = picture?.kind ?? "none";
        this.element.dataset.words = picture?.kind === "scene" && picture.focus.x < 0.5 ? "right" : "left";
      },
    });
    this.element.dataset.art = "none";
    this.element.dataset.words = "left";
    this.element.append(this.art.element, this.bust.element);
  }

  show(scene: SceneName, content: HTMLElement): void {
    this.element.dataset.scene = scene;
    if (this.content !== content) {
      this.content?.remove();
      this.content = content;
      this.element.append(content);
    }
    this.element.hidden = false;
    this.art.show(scene);
  }

  hide(): void {
    this.element.hidden = true;
    this.art.show(null);
  }

  preload(scenes: readonly SceneName[]): void {
    this.art.preload(scenes);
  }

  prepareVideo(scene: SceneName): void {
    this.art.prepareVideo(scene);
  }

  clearVideos(): void {
    this.art.clearVideos();
  }

  layOut(): void {
    this.art.layOut();
  }

  observeArt(observer: ResizeObserver): void {
    observer.observe(this.art.element);
  }
}
