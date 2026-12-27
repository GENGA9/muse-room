// @ts-nocheck
import { HOME_SCENES } from "../home-scenes.mjs";
import { createElement } from "../desktop/dom";
import type { ClipManifest, PhoneFiles, PictureRect, Scenery } from "./clip-manifest";
import { ClipPlayer, type ClipPlayerEvents, type ClipVitals, type ShowRecord, type ShownVideo } from "./clip-player";
import { ClipScene, type ClipStep } from "./clip-scene";
import type { ReadFailure } from "./clip-supply";
import { chooseClip, REST_CLIP, TALK_CLIP } from "./clip-choice";
import { coverPlacement, includeHair, moveFaceClear, type Placement, projectHitArea, type Size } from "./cover-geometry";
import fallbackRoom from "./fallback-room.svg";
import { describesBody, museZones, type MuseZones } from "./muse-zones";
import { leanTransform } from "./lean";
import { OPENING_PICTURE_SIZE, openingPosters, type OpeningPoster } from "./opening-posters";
import { createPoseBridge } from "./pose-bridge";
import type { GazeSide, Wish } from "./reactions";
import type { ExpressionName } from "../expressions";
import { MaidActor } from "./maid-actor";
import type { MaidFigure } from "./maid-picture";
import { clipOnMaid, maidManifest } from "./maid-set";
import { cutFillsView, usableCut } from "./phone-cut";
import { isPhoneViewport } from "./phone-screen";
import { SceneryLayer } from "./scenery-layer";
import { sceneFileAddress, type FileAddress, type SceneSource } from "./scene-choice";
import { addSubstitute, type StageStatus } from "./stage-status";
import { findTouchArea, listTouchAreas, toPicture, type TouchSpot } from "./touch-areas";
import { WELCOME_CLIP } from "./welcome";

const FACE_AREA = "face";
const PHONE_LOADS_AT_ONCE = 2;
const DESKTOP_LOADS_AT_ONCE = 1;
export const LONGEST_CLIP_WAIT_MS = 3500;
const RESTING: Wish = { id: 0, clip: REST_CLIP, once: false };
const TALKING: Wish = { id: 0, clip: TALK_CLIP, once: false };
const TURNED_PHONE_QUERY = "(pointer: coarse) and (max-height: 640px)";
const GAZE_CLIPS: Readonly<Record<string, GazeSide>> = { "look-left": "left", "look-right": "right" };

export interface StageEvents {
  onStatus(status: StageStatus): void;
  onFacePressed(): void;
  onWishEnded(id: number): void;
  onReset(): void;
  onLayout(): void;
  faceObstacles(): Placement[];
  frame?(scene: string, placed: Placement, view: { width: number; height: number }, maidFace?: PictureRect): Placement | null;
  onSceneryPressed(appId: string): void;
  canOpen(appId: string): boolean;
  mayPlay(clip: string): boolean;
  onScene(source: { manifest: ClipManifest; fileAddress: FileAddress } | null): void;
  onClipShown(step: ClipStep, video: ShownVideo): void;
  voiceTime?(video: ShownVideo): number | null;
  isExpected?(clip: string): boolean;
}

export function keepsWholeClips(): boolean {
  if (isPhoneViewport()) return true;
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(TURNED_PHONE_QUERY).matches;
}

interface Playback {
  clip: string | null;
  moving: boolean;
  blocked: boolean;
  retrying: boolean;
  substitute: ReadFailure | null;
  restFailure: ReadFailure | null;
}

export interface LentStage {
  layer: HTMLElement;
  manifest: ClipManifest;
  fileAddress: FileAddress;
  cutFiles: ReadonlyMap<string, string> | null;
}

export interface OpeningPicture {
  size: Size;
  src: string;
  face: PictureRect;
}

const freshPlayback = (): Playback => ({ clip: null, moving: true, blocked: false, retrying: false, substitute: null, restFailure: null });

export class CharacterStage {
  private readonly poster = createElement("img", { id: "still", alt: "", draggable: false });
  private readonly clipLayer = createElement("div", { id: "clip-layer" });
  private readonly faceButton = createElement("button", { id: "face", type: "button", ariaLabel: "뮤즈 얼굴" });
  private readonly reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  private readonly resizeObserver: ResizeObserver;
  private readonly onReducedMotionChange = () => this.updateMotion();
  private readonly scenery: SceneryLayer;
  private active: { manifest: ClipManifest; fileAddress: FileAddress; cut: PhoneFiles | null } | null = null;
  private cut: PhoneFiles | null = null;
  private hasSettledScene = false;
  private opening: { id: string; poster: OpeningPoster; size: Size; maid: boolean } | null = null;
  private maid: MaidFigure | null = null;
  private actor: MaidActor | null = null;
  private expression: ExpressionName = "normal";
  private speaking = false;
  private fadingPoster: HTMLImageElement | null = null;
  private manifest: ClipManifest | null = null;
  private scene: ClipScene | null = null;
  private player: ClipPlayer | null = null;
  private wish: Wish = RESTING;
  private urgent = true;
  private waiting: { id: number; until: number } | null = null;
  private waitTimer: ReturnType<typeof setTimeout> | undefined;
  private placed: Placement | null = null;
  private touchAreas: ReturnType<typeof listTouchAreas> = new Map();
  private sceneries: Scenery[] = [];
  private playback: Playback = freshPlayback();
  private keptShow: ShowRecord | null = null;
  private keptPastShow: ShowRecord | null = null;
  private lent = false;
  private joinsParts = true;

  constructor(
    private readonly element: HTMLElement,
    private readonly events: StageEvents,
    initialScene = "",
  ) {
    this.faceButton.hidden = true;
    this.faceButton.addEventListener("click", () => {
      if (!this.scene?.standing) this.events.onFacePressed();
    });
    this.element.append(this.poster, this.clipLayer, this.faceButton);
    this.scenery = new SceneryLayer(this.faceButton, {
      isTouchable: (x, y) => this.touchSpotAt(x, y) !== "around",
      canOpen: (appId) => this.events.canOpen(appId),
      open: (appId) => this.events.onSceneryPressed(appId),
    });
    this.resizeObserver = new ResizeObserver(() => this.layOut());
    this.showOpeningScene(initialScene);
    this.resizeObserver.observe(this.element);
    this.reducedMotion.addEventListener("change", this.onReducedMotionChange);
  }

  resume(): void {
    if (!this.still) this.player?.resume();
  }

  get sceneId(): string {
    return this.element.dataset.scene ?? "";
  }

  get ready(): boolean {
    return this.manifest !== null;
  }

  get showsMaid(): boolean {
    return this.maid !== null;
  }

  get videoStarted(): boolean {
    return !this.still && this.scene !== null;
  }

  clipReady(clip: string): boolean {
    return this.player?.isReady(clip) ?? false;
  }

  get readyToTalk(): boolean {
    const { player, manifest } = this;
    if (!player || !manifest || !keepsWholeClips()) return true;
    return [REST_CLIP, TALK_CLIP].every((clip) => !manifest.clips.has(clip) || player.isReady(clip) || player.isOnDemand(clip) || player.isOutOfReach(clip));
  }

  msUntilReady(clip: string): number | null {
    return this.player?.msUntilReady(clip) ?? null;
  }

  noteVoice(): void {
    this.player?.noteVoice();
  }

  pictureTime(video: ShownVideo): number {
    return this.player?.pictureTime(video) ?? video.currentTime;
  }

  clipStarting(clip: string): boolean {
    return this.player?.isStarting(clip) ?? false;
  }

  get stillMs(): number {
    return this.player?.stillMs ?? 0;
  }

  get lastShow(): ShowRecord | null {
    return this.player?.showRecord ?? this.keptShow;
  }

  get previousShow(): ShowRecord | null {
    return this.player?.showRecord ? (this.player.pastShowRecord ?? this.keptShow) : this.keptPastShow;
  }

  warmClip(clip: string): void {
    this.player?.warm(clip);
  }

  forgoClip(clip: string): void {
    this.player?.forgo(clip);
  }

  postponeClip(clip: string): void {
    this.player?.postpone(clip);
  }

  clipShare(clip: string): number | null {
    return this.player?.receivedShare(clip) ?? null;
  }

  clipArriving(clip: string): boolean {
    return this.player?.isArriving(clip) ?? false;
  }

  clipLost(clip: string): boolean {
    return this.player?.isOutOfReach(clip) ?? false;
  }

  fetchAhead(clip: string, urgent: boolean): void {
    const target = this.offers(clip);
    if (target !== null && target !== REST_CLIP) this.player?.ask(target, urgent);
  }

  get vitals(): ClipVitals | null {
    return keepsWholeClips() ? (this.player?.vitals ?? null) : null;
  }

  get mayLend(): boolean {
    return !this.lent && !this.maid && !this.still && this.active !== null && this.active.manifest.clips.has(WELCOME_CLIP);
  }

  lend(): LentStage | null {
    const { active } = this;
    if (!active || !this.mayLend) return null;
    this.events.onReset();
    this.clearPlayer();
    this.lent = true;
    this.cut = keepsWholeClips() ? active.cut : null;
    const fits = this.cut !== null && this.placeCut(this.cut);
    return { layer: this.clipLayer, manifest: active.manifest, fileAddress: active.fileAddress, cutFiles: fits ? active.cut!.files : null };
  }

  takeBack(): void {
    if (!this.lent) return;
    this.lent = false;
    this.updateMotion();
  }

  joinParts(on: boolean): void {
    if (this.joinsParts === on) return;
    this.joinsParts = on;
    if (!this.lent) this.updateMotion();
  }

  refreshScenery(): void {
    this.scenery.show(this.sceneries);
    if (this.placed) this.scenery.place(this.placed);
  }

  dispose(): void {
    this.lent = false;
    this.clearPlayer();
    this.clearFade();
    this.scenery.clear();
    this.manifest = null;
    this.active = null;
    this.resizeObserver.disconnect();
    this.reducedMotion.removeEventListener("change", this.onReducedMotionChange);
  }

  showOpeningScene(id: string, folder = HOME_SCENES.find((scene) => scene.id === id)?.folder): void {
    if (this.hasSettledScene) return;
    const poster = folder ? openingPosters.get(folder) : undefined;
    this.opening = poster ? { id, poster, size: OPENING_PICTURE_SIZE, maid: false } : null;
    const src = poster?.src ?? fallbackRoom;
    if (this.poster.getAttribute("src") !== src) this.poster.src = src;
    this.placeOpening();
  }

  showOpeningMaid({ src, size, face }: OpeningPicture): void {
    if (this.hasSettledScene) return;
    this.opening = { id: "", poster: { src, face }, size, maid: true };
    this.poster.src = src;
    this.placeOpening();
  }

  nameFace(name: string): void {
    this.faceButton.ariaLabel = `${name} 얼굴`;
  }

  express(expression: ExpressionName): void {
    this.expression = expression;
    this.actor?.express(expression);
  }

  speak(on: boolean): void {
    this.speaking = on;
    this.actor?.speak(on);
  }

  async load(id: string, source: SceneSource | undefined, signal: AbortSignal, maid: MaidFigure | null = null): Promise<boolean> {
    if (signal.aborted) return false;
    if (maid) {
      this.wear(id, maid);
      return true;
    }
    this.showOpeningScene(id, source?.folder ?? "");
    const fileAddress = source && sceneFileAddress(source, location.href);
    const next = new Image();
    if (source && fileAddress) {
      next.src = fileAddress(source.manifest.poster);
      const stop = () => next.removeAttribute("src");
      signal.addEventListener("abort", stop, { once: true });
      const ready = await next.decode().then(() => true, () => false);
      signal.removeEventListener("abort", stop);
      if (signal.aborted) return false;
      if (!ready) {
        this.showOpeningScene(id, "");
        return false;
      }
    }
    if (signal.aborted) return false;
    if (this.maid) {
      this.poster.src = source && fileAddress ? next.src : fallbackRoom;
      await this.poster.decode().catch(() => {});
      if (signal.aborted) return false;
      delete this.element.dataset.maid;
      this.maid = null;
    } else this.fadeFromPrevious(id);
    const hasFile = (file: string) => source?.files?.has(file) ?? true;
    this.active = source && fileAddress ? { manifest: source.manifest, fileAddress, cut: usableCut(source.manifest, hasFile) } : null;
    this.opening = null;
    this.hasSettledScene = true;
    this.element.dataset.scene = id;
    this.poster.src = this.active ? next.src : fallbackRoom;
    this.updateMotion();
    return true;
  }

  private wear(id: string, maid: MaidFigure): void {
    this.clearFade();
    this.maid = maid;
    this.active = { manifest: maidManifest(maid.entry), fileAddress: () => maid.room.src, cut: null };
    this.opening = null;
    this.hasSettledScene = true;
    this.element.dataset.scene = id;
    this.element.dataset.maid = maid.entry.id;
    this.updateMotion();
    this.poster.src = fallbackRoom;
  }

  private clearPlayer(): void {
    clearTimeout(this.waitTimer);
    this.actor?.dispose();
    this.actor = null;
    this.waiting = null;
    this.player?.dispose();
    [this.keptShow, this.keptPastShow] = [this.lastShow, this.previousShow];
    this.cut = null;
    this.player = null;
    this.scene = null;
    this.faceButton.hidden = true;
    this.faceButton.removeAttribute("data-placed");
    delete this.element.dataset.clip;
    delete this.element.dataset.part;
  }

  private updateMotion(): void {
    if (this.lent) return;
    this.clearPlayer();
    this.scenery.clear();
    this.sceneries = [];
    this.manifest = null;
    this.placed = null;
    this.touchAreas = new Map();
    this.events.onReset();
    this.events.onScene(this.active);
    if (!this.active) {
      this.layOut();
      return this.events.onStatus({ kind: "missing", failure: null });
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
    return this.reducedMotion.matches || (!this.maid && this.manifest?.clips.size === 0);
  }

  get gesturing(): boolean {
    return this.scene?.gesturing ?? false;
  }

  get restClips(): string[] {
    const { scene, manifest } = this;
    if (!scene || !manifest) return [];
    return [...manifest.clips].filter(([name, { rest }]) => rest && this.offers(name) === name).map(([name]) => name);
  }

  resolve(clip: string): string | null {
    return this.maid ? REST_CLIP : (this.scene?.resolve(clip) ?? null);
  }

  offers(clip: string): string | null {
    if (this.maid) return clipOnMaid(clip);
    const { scene } = this;
    if (!scene) return null;
    const mayCome = (name: string) => name === REST_CLIP || !this.player?.isOutOfReach(name);
    return chooseClip(clip, (name) => scene.has(name) && this.events.mayPlay(name) && mayCome(name));
  }

  museZones(): MuseZones | null {
    if (!this.manifest || !this.placed) return null;
    const origin = this.element.getBoundingClientRect();
    return museZones(this.manifest, { ...this.placed, left: this.placed.left + origin.left, top: this.placed.top + origin.top });
  }

  touchSpotAt(clientX: number, clientY: number): TouchSpot {
    if (!this.placed || this.scene?.standing) return "around";
    const origin = this.element.getBoundingClientRect();
    const { x, y } = toPicture(clientX - origin.left, clientY - origin.top, this.placed);
    return findTouchArea(this.touchAreas, x, y);
  }

  react(wish: Wish, urgent = true): void {
    this.wish = wish;
    this.urgent = urgent;
    this.element.dataset.reaction = wish.clip;
    this.leanTowards(wish);
    if (this.actor) this.actor.react(wish);
    else if (this.scene) this.follow(this.scene);
    else if (wish.once) this.events.onWishEnded(wish.id);
  }

  private follow(scene: ClipScene): void {
    clearTimeout(this.waitTimer);
    scene.react(this.mustWait() ? this.standIn : this.wish);
  }

  private get standIn(): Wish {
    return this.speaking && !keepsWholeClips() && this.clipReady(TALK_CLIP) ? TALKING : RESTING;
  }

  private get stillWaits(): boolean {
    return this.waiting !== null && performance.now() < this.waiting.until;
  }

  private mustWait(): boolean {
    const { wish } = this;
    const target = this.offers(wish.clip);
    if (target === null || target === REST_CLIP || this.clipReady(target)) {
      this.waiting = null;
      return false;
    }
    this.player?.ask(target, this.urgent);
    if (wish.id === RESTING.id) return false;
    const now = performance.now();
    if (this.waiting?.id !== wish.id) this.waiting = { id: wish.id, until: now + LONGEST_CLIP_WAIT_MS };
    const left = this.waiting.until - now;
    if (left <= 0) return false;
    this.waitTimer = setTimeout(() => {
      if (this.scene && this.wish.id === wish.id) this.follow(this.scene);
    }, left);
    return true;
  }

  private leanTowards({ clip }: Wish): void {
    const side = GAZE_CLIPS[clip];
    const leans = side !== undefined && !this.maid && !this.still && !this.scene?.canPlay(clip);
    const view = { width: this.element.clientWidth, height: this.element.clientHeight };
    this.element.style.setProperty("--lean", leanTransform(leans ? side : null, view));
  }

  private present(manifest: ClipManifest, fileAddress: FileAddress): void {
    this.manifest = manifest;
    this.touchAreas = listTouchAreas(manifest.hitAreas);
    this.sceneries = manifest.scenery ?? [];
    this.scenery.show(this.sceneries);
    if (this.maid) return this.stageMaid(this.maid);
    this.layOut();
    if (this.still) {
      return this.events.onStatus({ kind: "still", reducedMotion: this.reducedMotion.matches });
    }

    const wholeClips = keepsWholeClips();
    this.cut = wholeClips ? (this.active?.cut ?? null) : null;
    const cuts = this.cut ? [{ files: this.cut.files, wanted: this.placeCut(this.cut), joined: this.joinsParts }] : [];
    this.playback = freshPlayback();
    const isShown = () => this.manifest === manifest;
    const update = (change: Partial<Playback>) => {
      Object.assign(this.playback, change);
      if (isShown()) this.reportClips();
    };
    const events: ClipPlayerEvents = {
      onBlocked: () => update({ blocked: true }),
      onRetrying: () => update({ retrying: true }),
      onSubstituted: (failure) => update({ substitute: addSubstitute(this.playback.substitute, failure) }),
      onShown: (step, video) => {
        update({ clip: step.clip, moving: true, blocked: false, retrying: false });
        this.element.dataset.clip = step.clip;
        this.element.dataset.part = step.part;
        this.events.onClipShown(step, video);
      },
      onMoving: (moving) => update({ moving }),
      onArrived: () => {
        if (isShown() && this.scene && (!this.wish.once || this.stillWaits)) this.follow(this.scene);
      },
      isExpected: (clip) => this.events.isExpected?.(clip) ?? true,
      voiceTime: (video) => this.events.voiceTime?.(video) ?? null,
      onEnded: (step) => this.scene?.stepEnded(step),
      onLost: (clip, part, failure) => {
        if (clip === REST_CLIP) this.playback.restFailure = failure;
        const known = manifest.clips.get(clip);
        const lost = known?.lines ? "main" : part;
        if (lost === "main") manifest.clips.delete(clip);
        else if (known) manifest.clips.set(clip, { ...known, [lost]: undefined });
        this.scene?.partLost(clip, lost);
        this.reportClips();
      },
      onStranded: (clip, failure) => {
        const plays = this.scene?.current?.clip === clip;
        if (clip === REST_CLIP) update({ clip: null, restFailure: failure });
        else if (plays && isShown()) this.restage(manifest);
      },
      onRevived: () => update({ retrying: this.playback.clip === null }),
    };
    const loadsAtOnce = wholeClips ? PHONE_LOADS_AT_ONCE : DESKTOP_LOADS_AT_ONCE;
    const bridge = createPoseBridge(this.clipLayer, manifest);
    this.player = new ClipPlayer(this.clipLayer, manifest, fileAddress, events, bridge, undefined, loadsAtOnce, wholeClips, !wholeClips, ...cuts);
    this.scene = this.createScene(manifest);
    this.react(this.wish);
    this.reportClips();
  }

  private createScene({ clips }: ClipManifest): ClipScene {
    return new ClipScene(clips, {
      mayPlay: (clip) => this.events.mayPlay(clip) && (clip === REST_CLIP || this.clipReady(clip)),
      onStep: (step) => {
        void this.player?.show(step);
        if (step?.clip === REST_CLIP && this.player?.isOutOfReach(REST_CLIP)) this.reportClips();
      },
      onWishEnded: (id) => this.events.onWishEnded(id),
    });
  }

  private restage(manifest: ClipManifest): void {
    const scene = (this.scene = this.createScene(manifest));
    scene.react(RESTING);
    this.follow(scene);
  }

  private stageMaid(maid: MaidFigure): void {
    const { matches: reducedMotion } = this.reducedMotion;
    this.actor = new MaidActor(this.clipLayer, maid, !reducedMotion, (id) => this.events.onWishEnded(id));
    this.actor.express(this.expression);
    this.actor.speak(this.speaking);
    this.layOut();
    this.faceButton.hidden = false;
    this.react(this.wish);
    this.events.onStatus({ kind: "maid", name: maid.entry.name, reducedMotion });
  }

  private reportClips(): void {
    const step = this.scene?.current;
    const isLost = !step || (step.clip === REST_CLIP && this.player?.isOutOfReach(REST_CLIP));
    const { clip, moving, blocked, retrying, substitute, restFailure } = this.playback;
    this.faceButton.hidden = !step;
    if (isLost) {
      delete this.element.dataset.clip;
      return this.events.onStatus({ kind: "missing", failure: restFailure });
    }
    if (blocked) return this.events.onStatus({ kind: "blocked" });
    if (clip === null || !moving) return this.events.onStatus({ kind: "loading", retrying });
    this.events.onStatus({ kind: "playing", clips: [clip], substitute });
  }

  layOut(): void {
    this.placeScene();
    this.events.onLayout();
  }

  private picturePlacement(id: string, size: Size, face: PictureRect | undefined, hasBody: boolean, maid = this.maid !== null): Placement {
    const focus = face && { x: face.x + face.w / 2, y: face.y + face.h / 2 };
    const view = { width: this.element.clientWidth, height: this.element.clientHeight };
    const covered = coverPlacement(size, view, focus);
    return (maid ? this.events.frame?.(id, covered, view, face) : this.events.frame?.(id, covered, view)) ??
      (face && view.height > view.width && hasBody
        ? moveFaceClear(covered, view, includeHair(face), this.events.faceObstacles())
        : covered);
  }

  private setCoverPosition({ left, top }: Placement): void {
    this.element.style.setProperty("--cover-position", `${left}px ${top}px`);
  }

  private placeCut({ area }: PhoneFiles): boolean {
    if (!this.placed) return false;
    const view = { width: this.element.clientWidth, height: this.element.clientHeight };
    const { left, top, width, height } = projectHitArea(area, this.placed);
    const fills = cutFillsView(area, this.placed, view);
    this.clipLayer.toggleAttribute("data-cut-boxed", !fills);
    for (const [name, pixels] of Object.entries({ left, top, width, height })) this.clipLayer.style.setProperty(`--cut-${name}`, `${pixels}px`);
    return fills;
  }

  private placeOpening(): void {
    if (this.opening) {
      const { id, poster, size, maid } = this.opening;
      this.setCoverPosition(this.picturePlacement(id, size, poster.face, true, maid));
    } else {
      this.element.style.removeProperty("--cover-position");
    }
  }

  private placeScene(): void {
    if (!this.manifest) {
      this.placeOpening();
      return;
    }
    this.leanTowards(this.wish);
    const face = this.manifest.hitAreas.find(({ id }) => id === FACE_AREA);
    const placed = this.picturePlacement(this.sceneId, this.manifest, face, describesBody(this.manifest));
    this.placed = placed;
    this.actor?.place(placed);
    this.scenery.place(placed);
    this.setCoverPosition(placed);
    if (this.cut) {
      const wanted = this.placeCut(this.cut);
      this.player?.useCut(wanted);
    }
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
