// @ts-nocheck
import { createElement } from "../../desktop/dom";
import { focusPosition, framedImage, pictureOfScene, type SceneFiles, type SceneName, type ScenePicture } from "./scenes";

export class PictureShelf {
  private readonly loading = new Map<string, Promise<HTMLImageElement>>();
  private readonly loaded = new Map<string, HTMLImageElement>();

  ready(src: string): HTMLImageElement | null {
    return this.loaded.get(src) ?? null;
  }

  load(src: string): Promise<HTMLImageElement> {
    const known = this.loading.get(src);
    if (known) return known;
    const image = createElement("img", { alt: "", draggable: false, decoding: "async", src });
    const reading = image.decode().then(() => {
      if (this.loading.get(src) === reading) this.loaded.set(src, image);
      return image;
    });
    this.loading.set(src, reading);
    reading.catch(() => {
      if (this.loading.get(src) === reading) this.loading.delete(src);
    });
    return reading;
  }

  clear(): void {
    this.loading.clear();
    this.loaded.clear();
  }
}

export interface SceneArtHost {
  files(): SceneFiles | null;
  shelf: PictureShelf;
  onChange(picture: ScenePicture | null): void;
}

export const sceneMotionPreference = () => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");

function sceneVideo(loop: boolean): HTMLVideoElement {
  const video = createElement("video", { muted: true, loop, playsInline: true, disablePictureInPicture: true, preload: "auto", tabIndex: -1 });
  video.setAttribute("muted", "");
  return video;
}

function unloadVideo(video: HTMLVideoElement): void {
  video.pause();
  video.removeAttribute("src");
  video.load();
  video.remove();
}

export class SceneArt {
  readonly element = createElement("div", { className: "drawing-art", hidden: true });
  private wanted: string | null = null;
  private turn = 0;
  private picture: ScenePicture | null = null;
  private image: HTMLImageElement | null = null;
  private readonly prepared = new Map<string, HTMLVideoElement>();
  private endPlayback: (() => void) | null = null;

  constructor(private readonly host: SceneArtHost) {
    this.element.setAttribute("aria-hidden", "true");
  }

  get shown(): ScenePicture | null {
    return this.picture;
  }

  show(scene: SceneName | null): void {
    const picture = scene && pictureOfScene(scene, this.host.files());
    const wanted = picture ? `${scene} ${picture.src} ${picture.video ?? ""}` : null;
    if (wanted === this.wanted) return;
    this.wanted = wanted;
    const turn = ++this.turn;
    if (!picture) return this.takeDown();
    const ready = this.host.shelf.ready(picture.src);
    if (ready) return this.putUp(scene, picture, ready);
    this.takeDown();
    this.host.shelf.load(picture.src).then(
      (image) => {
        if (turn === this.turn) this.putUp(scene, picture, image);
      },
      () => {},
    );
  }

  preload(scenes: readonly SceneName[]): void {
    const files = this.host.files();
    for (const scene of scenes) {
      const picture = pictureOfScene(scene, files);
      if (picture) this.host.shelf.load(picture.src).catch(() => {});
    }
  }

  prepareVideo(scene: SceneName): void {
    if (sceneMotionPreference()?.matches) return;
    const src = pictureOfScene(scene, this.host.files())?.video;
    if (!src || this.prepared.has(src)) return;
    const video = sceneVideo(false);
    this.prepared.set(src, video);
    video.src = src;
  }

  clearVideos(): void {
    this.dropVideo();
    for (const video of this.prepared.values()) unloadVideo(video);
    this.prepared.clear();
  }

  layOut(): void {
    const { image, picture } = this;
    const box = { width: this.element.clientWidth, height: this.element.clientHeight };
    if (!image || picture?.kind !== "scene" || !box.width || !box.height || !image.naturalWidth) return;
    const size = { width: image.naturalWidth, height: image.naturalHeight };
    const { x, y } = focusPosition(picture.focus, box, size);
    this.element.style.setProperty("--focus", `${x.toFixed(2)}% ${y.toFixed(2)}%`);
    if (picture.framing) {
      const frame = framedImage(picture.framing, box, size);
      for (const [name, value] of Object.entries(frame)) {
        this.element.style.setProperty(`--drawing-frame-${name}`, `${value.toFixed(2)}px`);
      }
    }
  }

  private putUp(scene: SceneName | null, picture: ScenePicture, image: HTMLImageElement): void {
    this.dropVideo();
    this.picture = picture;
    this.image = image;
    this.element.dataset.kind = picture.kind;
    this.element.hidden = false;
    this.element.replaceChildren(image);
    this.host.onChange(picture);
    this.layOut();
    if (!picture.video || sceneMotionPreference()?.matches) return;
    if (scene === "title") {
      const video = sceneVideo(true);
      video.src = picture.video;
      this.play(video, false);
      return;
    }
    const ready = this.prepared.get(picture.video);
    if (ready && !ready.error && !ready.seeking && ready.readyState >= ready.HAVE_FUTURE_DATA) this.play(ready, true);
  }

  private takeDown(): void {
    this.dropVideo();
    this.picture = null;
    this.image = null;
    this.element.hidden = true;
    this.element.replaceChildren();
    this.host.onChange(null);
  }

  private play(video: HTMLVideoElement, prepared: boolean): void {
    let active = true;
    let frame: number | undefined;
    const leaveStill = () => {
      if (active) this.dropVideo();
    };
    const reveal = () => {
      if (active) video.setAttribute("data-playing", "");
    };
    const playing = () => {
      if (prepared && video.requestVideoFrameCallback) frame = video.requestVideoFrameCallback(reveal);
      else reveal();
    };
    video.addEventListener("playing", playing, { once: true });
    video.addEventListener("error", leaveStill);
    this.endPlayback = () => {
      active = false;
      if (frame !== undefined) video.cancelVideoFrameCallback(frame);
      video.removeEventListener("playing", playing);
      video.removeEventListener("error", leaveStill);
      video.removeAttribute("data-playing");
      if (!prepared) return unloadVideo(video);
      video.pause();
      if (!video.error && video.currentTime !== 0) video.currentTime = 0;
      video.remove();
    };
    this.element.append(video);
    video.play().catch(leaveStill);
  }

  private dropVideo(): void {
    this.endPlayback?.();
    this.endPlayback = null;
  }
}
