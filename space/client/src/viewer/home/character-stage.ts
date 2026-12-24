import { createElement } from "../desktop/dom";
import type { ClipManifest } from "./clip-manifest";
import { ClipPlayer, type ClipPlayerEvents } from "./clip-player";
import { ClipScene } from "./clip-scene";
import { REST_CLIP } from "./clip-choice";
import { coverPlacement, includeHair, moveFaceClear, type Placement, projectHitArea } from "./cover-geometry";
import fallbackRoom from "./fallback-room.svg";
import { describesBody, museZones, type MuseZones } from "./muse-zones";
import { leanTransform } from "./lean";
import { createPoseBridge } from "./pose-bridge";
import type { GazeSide, Wish } from "./reactions";
import { SceneryLayer } from "./scenery-layer";
import { sceneFileAddress, type FileAddress, type SceneSource } from "./scene-choice";
import { findTouchArea, listTouchAreas, toPicture, type TouchSpot } from "./touch-areas";

const FACE_AREA = "face";
const GAZE_CLIPS: Readonly<Record<string, GazeSide>> = { "look-left": "left", "look-right": "right" };

export type StageStatus =
  | { kind: "loading" }
  | { kind: "playing"; clips: string[] }
  | { kind: "still"; reducedMotion: boolean }
  | { kind: "missing"; reason: string };

export interface StageEvents {
  onStatus(status: StageStatus): void;
  onFacePressed(): void;
  onWishEnded(id: number): void;
  onReset(): void;
  onLayout(): void;
  faceObstacles(): Placement[];
  frame?(scene: string, placed: Placement, view: { width: number; height: number }): Placement | null;
  onSceneryPressed(appId: string): void;
}

export class CharacterStage {
  private readonly poster = createElement("img", { id: "still", alt: "", draggable: false });
  private readonly clipLayer = createElement("div", { id: "clip-layer" });
  private readonly faceButton = createElement("button", { id: "face", type: "button", ariaLabel: "뮤즈 얼굴" });
  private readonly reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  private readonly resizeObserver: ResizeObserver;
  private readonly onReducedMotionChange = () => this.updateMotion();
  private readonly scenery: SceneryLayer;
  private active: { manifest: ClipManifest; fileAddress: FileAddress } | null = null;
  private fadingPoster: HTMLImageElement | null = null;
  private manifest: ClipManifest | null = null;
  private scene: ClipScene | null = null;
  private player: ClipPlayer | null = null;
  private wish: Wish = { id: 0, clip: REST_CLIP, once: false };
  private placed: Placement | null = null;
  private touchAreas: ReturnType<typeof listTouchAreas> = new Map();

  constructor(
    private readonly element: HTMLElement,
    private readonly events: StageEvents,
  ) {
    this.faceButton.hidden = true;
    this.faceButton.addEventListener("click", () => {
      if (!this.scene?.standing) this.events.onFacePressed();
    });
    this.element.append(this.poster, this.clipLayer, this.faceButton);
    this.scenery = new SceneryLayer(this.faceButton, {
      isTouchable: (x, y) => this.touchSpotAt(x, y) !== "around",
      open: (appId) => this.events.onSceneryPressed(appId),
    });
    this.resizeObserver = new ResizeObserver(() => this.layOut());
    this.resizeObserver.observe(this.element);
    this.reducedMotion.addEventListener("change", this.onReducedMotionChange);
  }

  resume(): void {
    if (!this.still) this.player?.resume();
  }

  dispose(): void {
    this.clearPlayer();
    this.clearFade();
    this.scenery.clear();
    this.manifest = null;
    this.active = null;
    this.resizeObserver.disconnect();
    this.reducedMotion.removeEventListener("change", this.onReducedMotionChange);
  }

  async load(id: string, source: SceneSource | undefined, signal: AbortSignal): Promise<boolean> {
    const fileAddress = source && sceneFileAddress(source, location.href);
    const next = new Image();
    if (source && fileAddress) {
      next.src = fileAddress(source.manifest.poster);
      const stop = () => next.removeAttribute("src");
      signal.addEventListener("abort", stop, { once: true });
      const ready = await next.decode().then(() => true, () => false);
      signal.removeEventListener("abort", stop);
      if (!ready || signal.aborted) return false;
    }
    if (signal.aborted) return false;
    this.fadeFromPrevious(id);
    this.active = source && fileAddress ? { manifest: source.manifest, fileAddress } : null;
    this.element.dataset.scene = id;
    this.poster.src = this.active ? next.src : fallbackRoom;
    this.updateMotion();
    return true;
  }

  private clearPlayer(): void {
    this.player?.dispose();
    this.player = null;
    this.scene = null;
    this.faceButton.hidden = true;
    this.faceButton.removeAttribute("data-placed");
    delete this.element.dataset.clip;
    delete this.element.dataset.part;
  }

  private updateMotion(): void {
    this.clearPlayer();
    this.scenery.clear();
    this.manifest = null;
    this.placed = null;
    this.touchAreas = new Map();
    this.events.onReset();
    if (!this.active) {
      this.layOut();
      return this.events.onStatus({ kind: "missing", reason: "manifest.json 또는 정지 그림을 불러올 수 없습니다." });
    }
    const { manifest, fileAddress } = this.active;
    this.present({ ...manifest, clips: new Map(manifest.clips) }, fileAddress);
  }

  private clearFade(): void {
    this.fadingPoster?.getAnimations().forEach((animation) => animation.cancel());
    this.fadingPoster?.remove();
    this.fadingPoster = null;
  }

  private fadeFromPrevious(id: string): void {
    this.clearFade();
    if (!this.active || this.reducedMotion.matches || this.element.dataset.scene === id) return;
    const previous = createElement("img", { className: "previous-still", src: this.poster.src, alt: "" });
    previous.style.objectPosition = getComputedStyle(this.poster).objectPosition;
    previous.style.transform = getComputedStyle(this.poster).transform;
    this.element.append(previous);
    this.fadingPoster = previous;
    const clean = () => {
      previous.remove();
      if (this.fadingPoster === previous) this.fadingPoster = null;
    };
    void previous.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220 }).finished.then(clean, clean);
  }

  get still(): boolean {
    return this.reducedMotion.matches || this.manifest?.clips.size === 0;
  }

  get gesturing(): boolean {
    return this.scene?.gesturing ?? false;
  }

  get restClips(): string[] {
    const { scene, manifest } = this;
    if (!scene || !manifest) return [];
    return [...manifest.clips].filter(([name, { rest }]) => rest && scene.canPlay(name)).map(([name]) => name);
  }

  resolve(clip: string): string | null {
    return this.scene?.resolve(clip) ?? null;
  }

  museZones(): MuseZones | null {
    return this.manifest && this.placed ? museZones(this.manifest, this.placed) : null;
  }

  touchSpotAt(clientX: number, clientY: number): TouchSpot {
    if (!this.placed || this.scene?.standing) return "around";
    const { x, y } = toPicture(clientX, clientY, this.placed);
    return findTouchArea(this.touchAreas, x, y);
  }

  react(wish: Wish): void {
    this.wish = wish;
    this.element.dataset.reaction = wish.clip;
    this.leanTowards(wish);
    if (this.scene) this.scene.react(wish);
    else if (wish.once) this.events.onWishEnded(wish.id);
  }

  private leanTowards({ clip }: Wish): void {
    const side = GAZE_CLIPS[clip];
    const leans = side !== undefined && !this.still && !this.scene?.canPlay(clip);
    const view = { width: this.element.clientWidth, height: this.element.clientHeight };
    this.element.style.setProperty("--lean", leanTransform(leans ? side : null, view));
  }

  private present(manifest: ClipManifest, fileAddress: FileAddress): void {
    this.manifest = manifest;
    this.touchAreas = listTouchAreas(manifest.hitAreas);
    this.scenery.show(manifest.scenery ?? []);
    this.layOut();
    if (this.still) {
      return this.events.onStatus({ kind: "still", reducedMotion: this.reducedMotion.matches });
    }

    const scene = new ClipScene(manifest.clips, {
      onStep: (step) => void this.player?.show(step),
      onWishEnded: (id) => this.events.onWishEnded(id),
    });
    const events: ClipPlayerEvents = {
      onShown: ({ clip, part }) => {
        this.element.dataset.clip = clip;
        this.element.dataset.part = part;
      },
      onEnded: (step) => scene.stepEnded(step),
      onLost: (clip, part) => {
        if (part === "main") manifest.clips.delete(clip);
        scene.partLost(clip, part);
        this.reportClips(manifest, scene);
      },
    };
    this.player = new ClipPlayer(this.clipLayer, manifest, fileAddress, events, createPoseBridge(this.clipLayer, manifest));
    this.scene = scene;
    this.react(this.wish);
    this.reportClips(manifest, scene);
  }

  private reportClips(manifest: ClipManifest, scene: ClipScene): void {
    this.faceButton.hidden = !scene.current;
    if (scene.current) return this.events.onStatus({ kind: "playing", clips: [...manifest.clips.keys()] });
    delete this.element.dataset.clip;
    this.events.onStatus({ kind: "missing", reason: `${REST_CLIP} 영상을 재생하지 못했습니다` });
  }

  private layOut(): void {
    this.placeScene();
    this.events.onLayout();
  }

  private placeScene(): void {
    if (!this.manifest) {
      this.element.style.removeProperty("--cover-position");
      return;
    }
    this.leanTowards(this.wish);
    const face = this.manifest.hitAreas.find(({ id }) => id === FACE_AREA);
    const focus = face && { x: face.x + face.w / 2, y: face.y + face.h / 2 };
    const view = { width: this.element.clientWidth, height: this.element.clientHeight };
    const covered = coverPlacement(this.manifest, view, focus);
    const portrait = view.height > view.width;
    const placed =
      this.events.frame?.(this.element.dataset.scene ?? "", covered, view) ??
      (face && portrait && describesBody(this.manifest)
        ? moveFaceClear(covered, view, includeHair(face), this.events.faceObstacles())
        : covered);
    this.placed = placed;
    this.scenery.place(placed);
    this.element.style.setProperty("--cover-position", `${placed.left}px ${placed.top}px`);
    this.faceButton.toggleAttribute("data-placed", face !== undefined);
    if (!face) return;
    const { left, top, width, height } = projectHitArea(includeHair(face), placed);
    Object.assign(this.faceButton.style, {
      left: `${left}px`,
      top: `${top}px`,
      width: `${width}px`,
      height: `${height}px`,
    });
  }
}
