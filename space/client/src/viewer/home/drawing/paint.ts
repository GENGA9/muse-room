// @ts-nocheck
import { paintedStroke, PAPER, type Picture, type Stroke } from "./contract.js";
import { headOfPath, layerShares, smoothStroke, type Point } from "./strokes.js";

import { colorNamed, INK_WIDTH } from "./stroke-geometry.js";
const SENT_SIDE = 640;
const MOST_SENT_CHARS = 780_000;
const JPEG_QUALITIES = [0.9, 0.7, 0.5];

interface Layer {
  path: readonly Point[];
  color: string;
  width: number;
  fill: string | null;
}

const layersKept = new WeakMap<readonly Stroke[], readonly Layer[]>();


function layerOf(stroke: Stroke): Layer {
  const { points, color, width, fill } = paintedStroke(stroke);
  return { path: smoothStroke(points), color: colorNamed(color), width: width ?? INK_WIDTH, fill: fill ? colorNamed(fill) : null };
}

function layersOf(strokes: readonly Stroke[]): readonly Layer[] {
  const known = layersKept.get(strokes);
  if (known) return known;
  const layers = strokes.map(layerOf);
  layersKept.set(strokes, layers);
  return layers;
}

export function clearPaper(context: CanvasRenderingContext2D, side: number): void {
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, side, side);
  context.setTransform(side / PAPER, 0, 0, side / PAPER, 0, 0);
}

function paintFill(context: CanvasRenderingContext2D, points: readonly Point[], color: string, opacity: number): void {
  const [first] = points;
  if (!first || opacity === 0) return;
  context.globalAlpha = opacity;
  context.fillStyle = color;
  context.beginPath();
  context.moveTo(first.x, first.y);
  for (const { x, y } of points.slice(1)) context.lineTo(x, y);
  context.fill();
  context.globalAlpha = 1;
}

export function paintPath(context: CanvasRenderingContext2D, points: readonly Point[], color: string, width: number): void {
  const [first] = points;
  if (!first) return;
  context.lineCap = "round";
  context.lineJoin = "round";
  context.strokeStyle = color;
  context.lineWidth = width;
  context.beginPath();
  context.moveTo(first.x, first.y);
  if (points.length === 1) context.lineTo(first.x + 0.01, first.y);
  for (const { x, y } of points.slice(1)) context.lineTo(x, y);
  context.stroke();
}

export function paintStrokePicture(canvas: HTMLCanvasElement, strokes: readonly Stroke[], shown = 1): void {
  const context = canvas.getContext("2d");
  if (!context) return;
  clearPaper(context, canvas.width);
  const layers = layersOf(strokes);
  layerShares(layers, shown).forEach(({ line, fill }, index) => {
    const layer = layers[index]!;
    if (layer.fill !== null) paintFill(context, layer.path, layer.fill, fill);
    paintPath(context, headOfPath(layer.path, line), layer.color, layer.width);
  });
}

export function pictureOf(paint: (canvas: HTMLCanvasElement) => void): Picture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SENT_SIDE;
  paint(canvas);
  const png = canvas.toDataURL("image/png");
  if (png.length <= MOST_SENT_CHARS) return { mime: "image/png", data: png.slice(png.indexOf(",") + 1) };
  for (const quality of JPEG_QUALITIES) {
    const jpeg = canvas.toDataURL("image/jpeg", quality);
    if (jpeg.length <= MOST_SENT_CHARS) return { mime: "image/jpeg", data: jpeg.slice(jpeg.indexOf(",") + 1) };
  }
  throw new Error("그림이 너무 커서 보낼 수 없어요.");
}
