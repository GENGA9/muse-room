// @ts-nocheck
import { createElement } from "../desktop/dom";
import type { PictureRect } from "./clip-manifest";
import type { MaidClip } from "./maid-set";

export const CLIP_FADE_MS = 200;
export const CLIP_START_LIMIT_MS = 2000;
export const CLIP_RETRY_MS = 30_000;
export const MOST_CLIP_TRIES = 3;
export const CLIPS_KEPT = 4;
export const HOMEWARD_LIMIT_MS = 600;
export const CLIP_BYTES_KEPT = 24_000_000;

const READ_LIMIT_MS = 45_000;
const UNTOLD_PICTURE_MS = 150;
const MOST_REVIVALS = 3;
const HOMEWARD_SECONDS = 0.25;
const FASTEST_HOMEWARD = 16;
const AT_HOME_SECONDS = 0.06;
const EDGE_SHARE = 0.14;
const NEAR_PICTURE_EDGE = 0.002;
const LASTING_SCENES = new Set(["normal", "talk"]);
const GESTURE_EVENTS = ["pointerup", "touchend", "click", "keydown"] as const;

type Loss = "refused" | "broken";
type Start = "moving" | Loss;

const reasonOf = (error: unknown): Loss => (error instanceof Error && error.name === "NotAllowedError" ? "refused" : "broken");
const isSame = (one: MaidClip | null, other: MaidClip | null): boolean => one?.revision === other?.revision;

const percent = (share: number): string => `${Math.round(share * 1e6) / 1e4}%`;

function edgeMask(direction: string, from: number, length: number): string {
  const before = from > NEAR_PICTURE_EDGE ? EDGE_SHARE : 0;
  const after = from + length < 1 - NEAR_PICTURE_EDGE ? EDGE_SHARE : 0;
  const stops = [
    ...(before ? ["transparent 0%", `rgba(0, 0, 0, 0.5) ${percent(before / 2)}`] : []),
    `#000 ${percent(before)}`,
    `#000 ${percent(1 - after)}`,
    ...(after ? [`rgba(0, 0, 0, 0.5) ${percent(1 - after / 2)}`, "transparent 100%"] : []),
  ];
  return `linear-gradient(${direction}, ${stops.join(", ")})`;
}

export function softEdges({ x, y, w, h }: PictureRect): string {
  return `${edgeMask("to right", x, w)}, ${edgeMask("to bottom", y, h)}`;
}

function firstPicture(video: HTMLVideoElement, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    let untold: ReturnType<typeof setTimeout> | undefined;
    const settle = (seen: boolean) => {
      clearTimeout(limit);
      clearTimeout(untold);
      listening.abort();
      resolve(seen);
    };
    const limit = setTimeout(() => settle(false), CLIP_START_LIMIT_MS);
    const listening = new AbortController();
    signal.addEventListener("abort", () => settle(false), { signal: listening.signal });
    video.addEventListener("error", () => settle(false), { signal: listening.signal });
    video.addEventListener(
      "timeupdate",
      () => {
        if (video.currentTime > 0) untold ??= setTimeout(() => settle(true), UNTOLD_PICTURE_MS);
      },
      { signal: listening.signal },
    );
    if (typeof video.requestVideoFrameCallback === "function") video.requestVideoFrameCallback(() => settle(true));
  });
}

class Reel {
  readonly element = createElement("div", { className: "maid-clip" });
  readonly video = createElement("video", { muted: true, playsInline: true, preload: "auto", tabIndex: -1 });
  readonly url: string;
  revivals = 0;
  goesHome = false;
  private homeward: Promise<void> | null = null;
  private readonly lifetime = new AbortController();

  constructor(readonly clip: MaidClip, film: Blob, area: PictureRect) {
    this.url = URL.createObjectURL(film);
    this.element.dataset.scene = clip.scene;
    this.element.style.opacity = "0";
    this.video.defaultMuted = true;
    this.video.disablePictureInPicture = true;
    this.video.loop = clip.loop;
    this.video.src = this.url;
    this.element.append(this.video);
    this.frame(area);
  }

  frame(area: PictureRect): void {
    const { x, y, w, h } = area;
    const mask = softEdges(area);
    Object.assign(this.element.style, { left: percent(x), top: percent(y), width: percent(w), height: percent(h), maskImage: mask, webkitMaskImage: mask });
    Object.assign(this.video.style, { left: percent(-x / w), top: percent(-y / h), width: percent(1 / w), height: percent(1 / h) });
  }

  on(type: "ended" | "pause" | "error", listener: () => void): void {
    this.video.addEventListener(type, listener, { signal: this.lifetime.signal });
  }

  goHome(): Promise<void> {
    this.goesHome = true;
    this.homeward ??= this.hurryToFirstPose();
    return this.homeward;
  }

  stay(): void {
    if (!this.goesHome) return;
    this.goesHome = false;
    this.homeward = null;
    const { video } = this;
    if (video.ended) video.currentTime = 0;
    video.loop = this.clip.loop;
    video.playbackRate = 1;
    video.play().catch(() => {});
  }

  private async hurryToFirstPose(): Promise<void> {
    const { video } = this;
    const { currentTime: passed, duration, paused } = video;
    const left = duration - passed;
    const nearest = this.clip.loop ? Math.min(passed, left) : left;
    if (!Number.isFinite(duration) || paused || nearest < AT_HOME_SECONDS) return video.pause();
    video.loop = false;
    if (nearest < left) video.currentTime = duration - passed;
    video.playbackRate = Math.min(Math.max(nearest / HOMEWARD_SECONDS, 1), FASTEST_HOMEWARD);
    await new Promise<void>((resolve) => {
      const arrive = () => {
        clearTimeout(limit);
        resolve();
      };
      const limit = setTimeout(arrive, HOMEWARD_LIMIT_MS);
      this.on("ended", arrive);
      this.lifetime.signal.addEventListener("abort", arrive);
    });
  }

  async begin(): Promise<Start> {
    const seen = firstPicture(this.video, this.lifetime.signal);
    const refusal = this.video.play().then(() => null, reasonOf);
    const reason = await Promise.race([refusal, seen.then(() => null)]);
    return reason ?? ((await seen) ? "moving" : "broken");
  }

  fade(from: number, to: number): Promise<unknown> {
    this.element.style.opacity = String(to);
    return this.element.animate([{ opacity: from }, { opacity: to }], { duration: CLIP_FADE_MS, easing: "ease-in-out" }).finished;
  }

  finishFade(): void {
    this.element.getAnimations().forEach((animation) => animation.finish());
  }

  dispose(): void {
    if (this.lifetime.signal.aborted) return;
    this.lifetime.abort();
    this.element.getAnimations().forEach((animation) => animation.cancel());
    this.video.pause();
    this.element.remove();
    this.video.removeAttribute("src");
    this.video.load();
    URL.revokeObjectURL(this.url);
  }
}

export class ClipShelf {
  private readonly kept = new Map<string, { clip: MaidClip; film: Blob }>();
  private readonly failures = new Map<string, { tries: number; at: number }>();
  private waiting: MaidClip[] = [];
  private reading: MaidClip | null = null;
  private disposed = false;

  constructor(
    private readonly read: (clip: MaidClip) => Promise<Blob>,
    private readonly onRead: (clip: MaidClip, arrived: boolean) => void,
    private readonly isInUse: (clip: MaidClip) => boolean,
  ) {}

  has({ revision }: MaidClip): boolean {
    return this.kept.has(revision);
  }

  take(clip: MaidClip): Blob | null {
    const item = this.kept.get(clip.revision);
    if (!item || !this.mayTry(clip)) return null;
    this.kept.delete(clip.revision);
    this.kept.set(clip.revision, item);
    return item.film;
  }

  ask(clip: MaidClip, urgent: boolean): void {
    const { revision } = clip;
    if (this.kept.has(revision) || this.reading?.revision === revision || !this.mayTry(clip)) return;
    const known = this.waiting.some((other) => other.revision === revision);
    if (known && !urgent) return;
    const others = this.waiting.filter((other) => other.revision !== revision);
    this.waiting = urgent ? [clip, ...others] : [...others, clip];
    void this.next();
  }

  fail({ revision }: MaidClip): void {
    this.failures.set(revision, { tries: (this.failures.get(revision)?.tries ?? 0) + 1, at: Date.now() });
  }

  isGivenUp({ revision }: MaidClip): boolean {
    return (this.failures.get(revision)?.tries ?? 0) >= MOST_CLIP_TRIES;
  }

  keepOnly(clips: readonly MaidClip[]): void {
    const offered = new Set(clips.map(({ revision }) => revision));
    this.waiting = this.waiting.filter(({ revision }) => offered.has(revision));
    for (const revision of [...this.kept.keys()]) if (!offered.has(revision)) this.kept.delete(revision);
  }

  dispose(): void {
    this.disposed = true;
    this.waiting = [];
    this.kept.clear();
  }

  private mayTry(clip: MaidClip): boolean {
    const failure = this.failures.get(clip.revision);
    return !failure || (!this.isGivenUp(clip) && Date.now() - failure.at >= CLIP_RETRY_MS);
  }

  private async next(): Promise<void> {
    if (this.reading || this.disposed) return;
    const clip = this.waiting.shift();
    if (!clip) return;
    this.reading = clip;
    let film: Blob | null = null;
    try {
      film = await this.readInTime(clip);
    } catch (error) {
      console.warn(`maid clip ${clip.scene}`, error);
    }
    if (this.disposed) return;
    this.reading = null;
    if (film) {
      this.kept.set(clip.revision, { clip, film });
      this.makeRoom(clip);
    } else this.fail(clip);
    this.onRead(clip, film !== null);
    void this.next();
  }

  private readInTime(clip: MaidClip): Promise<Blob> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error("영상을 읽는 시간이 너무 오래 걸립니다.")), READ_LIMIT_MS);
    });
    return Promise.race([this.read(clip), limit]).finally(() => clearTimeout(timer));
  }

  private makeRoom(newest: MaidClip): void {
    const items = [...this.kept.values()];
    let bytes = items.reduce((sum, { film }) => sum + film.size, 0);
    const loose = items.filter(({ clip }) => clip !== newest && !this.isInUse(clip));
    const passing = loose.filter(({ clip }) => !LASTING_SCENES.has(clip.scene));
    const lasting = loose.filter(({ clip }) => LASTING_SCENES.has(clip.scene));
    for (const { clip, film } of [...passing, ...lasting]) {
      if (this.kept.size <= CLIPS_KEPT && bytes <= CLIP_BYTES_KEPT) return;
      this.kept.delete(clip.revision);
      bytes -= film.size;
    }
  }
}

export interface ClipEvents {
  read(clip: MaidClip): Promise<Blob>;
  onCover(scene: string | null): void;
  onOver(clip: MaidClip): void;
}

export class MaidClipPlayer {
  private readonly shelf: ClipShelf;
  private readonly lifetime = new AbortController();
  private target: MaidClip | null = null;
  private front: Reel | null = null;
  private next: Reel | null = null;
  private under: Reel | null = null;
  private leaving: Reel | null = null;
  private acting: MaidClip | null = null;
  private turn = 0;
  private gesture: AbortController | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly layer: HTMLElement,
    private area: PictureRect,
    private readonly events: ClipEvents,
  ) {
    this.shelf = new ClipShelf(events.read, (clip, arrived) => this.clipRead(clip, arrived), (clip) => isSame(clip, this.target));
    document.addEventListener("visibilitychange", () => (document.hidden ? this.rest() : this.wake()), { signal: this.lifetime.signal });
  }

  get covers(): boolean {
    return this.front !== null;
  }

  get busy(): boolean {
    return this.acting !== null;
  }

  has(clip: MaidClip): boolean {
    return this.shelf.has(clip);
  }

  show(clip: MaidClip | null): void {
    if (isSame(clip, this.target)) return;
    this.target = clip;
    this.acting = null;
    clearTimeout(this.retryTimer);
    this.follow();
  }

  prepare(clips: readonly MaidClip[]): void {
    if (document.hidden) return;
    for (const clip of clips) this.shelf.ask(clip, false);
  }

  offer(clips: readonly MaidClip[], area: PictureRect): void {
    this.shelf.keepOnly(clips);
    this.area = area;
    for (const reel of [this.front, this.next, this.under, this.leaving]) reel?.frame(area);
  }

  dispose(): void {
    this.lifetime.abort();
    this.gesture?.abort();
    clearTimeout(this.retryTimer);
    this.target = null;
    this.acting = null;
    this.shelf.dispose();
    for (const reel of [this.front, this.next, this.under, this.leaving]) reel?.dispose();
    this.front = this.next = this.under = this.leaving = null;
  }

  private follow(): void {
    this.next?.dispose();
    this.next = null;
    const turn = ++this.turn;
    const { target, front } = this;
    if (target && front && isSame(front.clip, target)) {
      if (!target.loop) this.acting = target;
      return front.stay();
    }
    const mayPlay = !document.hidden && !this.gesture;
    const film = target && mayPlay ? this.shelf.take(target) : null;
    if (target && film) return void this.start(target, film);
    void this.leave(turn);
    if (target && mayPlay) this.shelf.ask(target, true);
  }

  private async leave(turn: number): Promise<void> {
    if (this.front && !document.hidden) await this.front.goHome();
    if (turn === this.turn) this.uncover();
  }

  private async start(clip: MaidClip, film: Blob): Promise<void> {
    this.settle();
    if (!clip.loop) this.acting = clip;
    const reel = new Reel(clip, film, this.area);
    this.next = reel;
    this.layer.append(reel.element);
    await this.front?.goHome();
    if (this.next !== reel) return;
    const start = await reel.begin();
    if (this.next !== reel) return reel.dispose();
    this.next = null;
    if (start !== "moving") {
      reel.dispose();
      return this.lose(clip, start);
    }
    this.settle();
    this.under = this.front;
    this.front = reel;
    this.listen(reel);
    this.events.onCover(clip.scene);
    if (reel.video.ended) return this.endFront(reel);
    await reel.fade(0, 1).catch(() => {});
    if (this.front === reel) this.dropUnder();
  }

  private listen(reel: Reel): void {
    reel.on("ended", () => this.endFront(reel));
    reel.on("error", () => {
      if (this.front === reel) this.lose(reel.clip, "broken");
    });
    reel.on("pause", () => {
      if (this.front === reel && !document.hidden && !reel.video.ended && !reel.goesHome) this.revive(reel);
    });
  }

  private revive(reel: Reel): void {
    if (reel.revivals++ >= MOST_REVIVALS) return this.lose(reel.clip, "broken");
    reel.video.play().catch((error: unknown) => {
      if (this.front === reel && !document.hidden) this.lose(reel.clip, reasonOf(error));
    });
  }

  private endFront(reel: Reel): void {
    if (this.front === reel && reel.video.ended && !reel.goesHome) this.uncover(() => this.finish(reel.clip));
  }

  private finish(clip: MaidClip): void {
    if (isSame(this.acting, clip)) this.acting = null;
    if (!clip.loop && isSame(this.target, clip)) this.events.onOver(clip);
  }

  private lose(clip: MaidClip, reason: Loss): void {
    if (reason === "refused") this.awaitGesture();
    else this.shelf.fail(clip);
    this.uncover();
    if (clip.loop && reason === "broken") this.tryLater(clip);
    this.finish(clip);
  }

  private tryLater(clip: MaidClip): void {
    clearTimeout(this.retryTimer);
    if (this.shelf.isGivenUp(clip)) return;
    this.retryTimer = setTimeout(() => {
      if (isSame(this.target, clip)) this.follow();
    }, CLIP_RETRY_MS);
  }

  private clipRead(clip: MaidClip, arrived: boolean): void {
    if (!isSame(this.target, clip)) return;
    if (arrived) return this.follow();
    if (clip.loop) this.tryLater(clip);
    else this.finish(clip);
  }

  private uncover(gone: () => void = () => {}): void {
    const reel = this.front;
    if (!reel) return gone();
    this.settle();
    this.front = null;
    this.leaving = reel;
    this.events.onCover(null);
    const drop = () => {
      reel.dispose();
      if (this.leaving === reel) this.leaving = null;
      gone();
    };
    if (document.hidden) return drop();
    void reel.fade(1, 0).then(drop, () => {});
  }

  private settle(): void {
    if (!this.front) return;
    this.front.finishFade();
    this.dropUnder();
    this.leaving?.dispose();
    this.leaving = null;
  }

  private dropUnder(): void {
    this.under?.dispose();
    this.under = null;
  }

  private rest(): void {
    this.next?.dispose();
    this.next = null;
    this.settle();
    const { front } = this;
    if (front?.clip.loop) return front.video.pause();
    this.uncover();
    if (this.acting) this.finish(this.acting);
  }

  private wake(): void {
    const { front } = this;
    if (front) {
      front.revivals = 0;
      front.stay();
      if (isSame(front.clip, this.target)) this.revive(front);
    }
    this.follow();
  }

  private awaitGesture(): void {
    this.gesture?.abort();
    const listening = (this.gesture = new AbortController());
    const again = () => {
      listening.abort();
      this.gesture = null;
      this.follow();
    };
    for (const type of GESTURE_EVENTS) document.addEventListener(type, again, { capture: true, signal: listening.signal });
  }
}
