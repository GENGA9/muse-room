// @ts-nocheck
import { createElement } from "../desktop/dom";
import type { PictureRect } from "./clip-manifest";
import type { Size } from "./cover-geometry";
import {
  clipAreaAround,
  expressionAround,
  mouthAround,
  type MaidClip,
  type MaidEntry,
  type MaidScene,
  type MaidSource,
  upperBodyAround,
} from "./maid-set";

const READ_LIMIT_MS = 45_000;
const RETRY_AFTER_MS = 30_000;
const PORTRAIT_SIDE = 192;
const OPENING_WIDTH = 480;
const EDGE_SHARE = 0.2;
const MOUTH_EDGE_SHARE = 0.28;

export interface PictureStudio {
  decode(url: string): Promise<HTMLImageElement>;
  crop(image: HTMLImageElement, box: PictureRect, edge: number): HTMLCanvasElement;
  shrink(image: HTMLImageElement, box: PictureRect, size: Size, quality: number): string;
}

function brush(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const context = canvas.getContext("2d");
  if (!context) throw new Error("그림을 그릴 수 없습니다.");
  return context;
}

function fadeEdges(context: CanvasRenderingContext2D, { width, height }: Size, edge: number): void {
  context.globalCompositeOperation = "destination-in";
  for (const [toX, toY] of [[width, 0], [0, height]] as const) {
    const gradient = context.createLinearGradient(0, 0, toX, toY);
    for (const [at, alpha] of [[0, 0], [edge * 0.25, 0.1], [edge * 0.75, 0.9], [edge, 1]] as const) {
      gradient.addColorStop(at, `rgba(0, 0, 0, ${alpha})`);
      gradient.addColorStop(1 - at, `rgba(0, 0, 0, ${alpha})`);
    }
    context.fillStyle = gradient;
    context.fillRect(0, 0, width, height);
  }
}

export const browserStudio: PictureStudio = {
  async decode(url) {
    const image = createElement("img", { alt: "", draggable: false, decoding: "sync", src: url });
    await image.decode();
    return image;
  },
  crop(image, box, edge) {
    const width = Math.max(1, Math.round(box.w * image.naturalWidth));
    const height = Math.max(1, Math.round(box.h * image.naturalHeight));
    const canvas = createElement("canvas", { width, height });
    const context = brush(canvas);
    context.drawImage(image, box.x * image.naturalWidth, box.y * image.naturalHeight, width, height, 0, 0, width, height);
    fadeEdges(context, { width, height }, edge);
    return canvas;
  },
  shrink(image, box, { width, height }, quality) {
    const canvas = createElement("canvas", { width, height });
    const context = brush(canvas);
    context.imageSmoothingQuality = "high";
    context.drawImage(
      image,
      box.x * image.naturalWidth,
      box.y * image.naturalHeight,
      box.w * image.naturalWidth,
      box.h * image.naturalHeight,
      0,
      0,
      width,
      height,
    );
    return canvas.toDataURL("image/webp", quality);
  },
};

function within<T>(work: Promise<T>, limitMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("그림을 읽는 시간이 너무 오래 걸립니다.")), limitMs);
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

export function portraitBox({ face, width, height }: MaidEntry): PictureRect {
  const side = Math.min(Math.max(face.w * width, face.h * height) * 1.9, width, height);
  const centreX = (face.x + face.w / 2) * width;
  const centreY = (face.y + face.h * 0.36) * height;
  const left = Math.min(Math.max(centreX - side / 2, 0), width - side);
  const top = Math.min(Math.max(centreY - side / 2, 0), height - side);
  return { x: left / width, y: top / height, w: side / width, h: side / height };
}

export interface FaceLayer {
  scene: MaidScene;
  box: PictureRect;
  canvas: HTMLCanvasElement;
}

export class MaidFigure {
  private readonly layers = new Map<MaidScene, FaceLayer>();
  private readonly reading = new Map<MaidScene, Promise<FaceLayer | null>>();
  private readonly failedAt = new Map<MaidScene, number>();
  private readonly clipListeners = new Set<() => void>();
  private offered: Pick<MaidEntry, "clips" | "clipArea">;

  private constructor(
    readonly entry: MaidEntry,
    readonly room: HTMLImageElement,
    readonly body: { box: PictureRect; canvas: HTMLCanvasElement },
    readonly portrait: string,
    readonly opening: string,
    private readonly source: MaidSource,
    private readonly studio: PictureStudio,
  ) {
    this.offered = entry;
  }

  static async read(entry: MaidEntry, source: MaidSource, studio: PictureStudio = browserStudio): Promise<MaidFigure> {
    const room = await MaidFigure.decode(entry, "normal", source, studio);
    const box = upperBodyAround(entry.face);
    const openingSize = { width: OPENING_WIDTH, height: Math.round((OPENING_WIDTH * entry.height) / entry.width) };
    return new MaidFigure(
      entry,
      room,
      { box, canvas: studio.crop(room, box, EDGE_SHARE) },
      studio.shrink(room, portraitBox(entry), { width: PORTRAIT_SIDE, height: PORTRAIT_SIDE }, 0.86),
      studio.shrink(room, { x: 0, y: 0, w: 1, h: 1 }, openingSize, 0.6),
      source,
      studio,
    );
  }

  private static async decode(entry: MaidEntry, scene: MaidScene, source: MaidSource, studio: PictureStudio): Promise<HTMLImageElement> {
    const image = await within(source.picture(entry, scene).then((url) => studio.decode(url)), READ_LIMIT_MS);
    if (image.naturalWidth !== entry.width || image.naturalHeight !== entry.height) {
      throw new Error("그림 크기가 등록한 크기와 다릅니다.");
    }
    return image;
  }

  get clips(): readonly MaidClip[] {
    return this.source.clip ? (this.offered.clips ?? []) : [];
  }

  get clipArea(): PictureRect {
    return clipAreaAround(this.entry.face, this.offered.clipArea);
  }

  offerClips({ clips, clipArea }: MaidEntry): void {
    const described = (offer: Pick<MaidEntry, "clips" | "clipArea">) => JSON.stringify([offer.clips ?? [], offer.clipArea]);
    if (described({ clips, clipArea }) === described(this.offered)) return;
    this.offered = { clips, clipArea };
    for (const listener of this.clipListeners) listener();
  }

  onClips(listener: () => void): () => void {
    this.clipListeners.add(listener);
    return () => this.clipListeners.delete(listener);
  }

  readClip(clip: MaidClip): Promise<Blob> {
    return this.source.clip ? this.source.clip(this.entry, clip) : Promise.reject(new Error("영상을 읽을 수 없습니다."));
  }

  has(scene: MaidScene): boolean {
    return this.entry.scenes.includes(scene);
  }

  ready(scene: MaidScene): FaceLayer | null {
    return this.layers.get(scene) ?? null;
  }

  async layer(scene: MaidScene): Promise<FaceLayer | null> {
    const known = this.layers.get(scene);
    if (known) return known;
    if (!this.has(scene) || Date.now() - (this.failedAt.get(scene) ?? -Infinity) < RETRY_AFTER_MS) return null;
    let reading = this.reading.get(scene);
    if (!reading) {
      reading = this.readLayer(scene).finally(() => this.reading.delete(scene));
      this.reading.set(scene, reading);
    }
    return reading;
  }

  private async readLayer(scene: MaidScene): Promise<FaceLayer | null> {
    const { entry, source, studio } = this;
    try {
      const image = await MaidFigure.decode(entry, scene, source, studio);
      const talks = scene === "talk";
      const box = talks ? mouthAround(entry.face) : expressionAround(entry.face);
      const layer = { scene, box, canvas: studio.crop(image, box, talks ? MOUTH_EDGE_SHARE : EDGE_SHARE) };
      this.layers.set(scene, layer);
      return layer;
    } catch (error) {
      console.warn(`maid picture ${entry.id}/${scene}`, error);
      this.failedAt.set(scene, Date.now());
      return null;
    }
  }
}
