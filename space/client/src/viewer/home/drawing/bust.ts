// @ts-nocheck
import { createElement } from "../../desktop/dom";
import type { ExpressionName } from "../../expressions";
import { clamp } from "../../math";
import type { RoleplayArt } from "../../roleplay/art";
import type { PictureRect } from "../clip-manifest";
import { faceOfExpression, type MaidEntry, type MaidScene, type MaidSource } from "../maid-set";

export interface BustPicture {
  src: string;
  crop: PictureRect;
  width: number;
  height: number;
}

export type BustSource = (expression: ExpressionName) => Promise<BustPicture | null>;

const MUSE_SIZE = { width: 1047, height: 1600 };
const MUSE_CROP: PictureRect = { x: 0.2, y: 0.015, w: 0.63, h: 0.41 };
const HEADROOM = 1.05;
const HEIGHT_IN_FACES = 3.9;
const WIDTH_IN_FACES = 2.25;

export function bustAround({ x, y, w, h }: PictureRect): PictureRect {
  const left = clamp(x + w / 2 - w * WIDTH_IN_FACES, 0, 1);
  const right = clamp(x + w / 2 + w * WIDTH_IN_FACES, 0, 1);
  const top = clamp(y - h * HEADROOM, 0, 1);
  const bottom = clamp(y - h * HEADROOM + h * HEIGHT_IN_FACES, 0, 1);
  return { x: left, y: top, w: right - left, h: bottom - top };
}

export function museBust(art: Pick<RoleplayArt, "portrait"> | undefined): BustSource {
  return async (expression) => {
    const src = art?.portrait(`muse-maid-${expression}`) ?? art?.portrait("muse-maid-normal");
    return src ? { src, crop: MUSE_CROP, ...MUSE_SIZE } : null;
  };
}

export function maidBust(entry: MaidEntry, source: Pick<MaidSource, "picture">): BustSource {
  const kept = new Map<MaidScene, Promise<string>>();
  const read = (scene: MaidScene): Promise<string> => {
    const known = kept.get(scene);
    if (known) return known;
    const reading = source.picture(entry, scene);
    kept.set(scene, reading);
    reading.catch(() => kept.delete(scene));
    return reading;
  };
  return async (expression) => {
    const wanted = faceOfExpression(expression);
    const scene = entry.scenes.includes(wanted) ? wanted : "normal";
    const src = await read(scene).catch(() => (scene === "normal" ? null : read("normal").catch(() => null)));
    return src ? { src, crop: bustAround(entry.face), width: entry.width, height: entry.height } : null;
  };
}

export class Bust {
  readonly element = createElement("div", { className: "drawing-bust" });
  private readonly image = createElement("img", { alt: "", draggable: false });
  private turn = 0;
  private shown: ExpressionName | null = null;

  constructor(private readonly source: () => BustSource) {
    this.element.append(this.image);
    this.element.hidden = true;
  }

  get expression(): ExpressionName | null {
    return this.shown;
  }

  async show(expression: ExpressionName): Promise<void> {
    const turn = ++this.turn;
    this.shown = expression;
    const picture = await this.source()(expression).catch(() => null);
    if (turn !== this.turn) return;
    this.element.dataset.expression = expression;
    this.element.hidden = picture === null;
    if (!picture) return;
    const { src, crop, width, height } = picture;
    if (this.image.src !== src) this.image.src = src;
    this.element.style.aspectRatio = `${(crop.w * width) / (crop.h * height)}`;
    Object.assign(this.image.style, {
      width: `${100 / crop.w}%`,
      height: `${100 / crop.h}%`,
      left: `${(-crop.x / crop.w) * 100}%`,
      top: `${(-crop.y / crop.h) * 100}%`,
    });
  }
}
