// @ts-nocheck
import type { Stroke } from "./contract.js";
import { createMusePainter, LOOKS } from "./muse-look.js";
import { materialForStrokes, type MuseMaterial } from "./muse-material.js";

const painters = {
  pencil: createMusePainter(LOOKS.pencil),
  crayon: createMusePainter(LOOKS.crayon),
  marker: createMusePainter(LOOKS.marker),
};

export function prepareMusePicture(strokes: readonly Stroke[], material: MuseMaterial): Promise<void> {
  return painters[material].prepare(strokes);
}

export function paintMusePicture(canvas: HTMLCanvasElement, strokes: readonly Stroke[], shown = 1, material = materialForStrokes(strokes)): void {
  canvas.dataset.material = material;
  painters[material](canvas, strokes, shown);
}

export function finishMusePicture(canvas: HTMLCanvasElement, strokes: readonly Stroke[], material = materialForStrokes(strokes)): Promise<void> {
  canvas.dataset.material = material;
  return painters[material].finish(canvas, strokes);
}
