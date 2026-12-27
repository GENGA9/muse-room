// @ts-nocheck
import { PAPER, type Picture, type Stroke } from "./contract";
import { headOfPath, smoothStroke, strokeShares, type Point } from "./strokes";

const INK = "#25304a";
const INK_WIDTH = 1.6;
const SENT_SIDE = 640;
const MOST_SENT_CHARS = 780_000;
const JPEG_QUALITIES = [0.9, 0.7, 0.5];

export function clearPaper(context: CanvasRenderingContext2D, side: number): void {
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, side, side);
  context.setTransform(side / PAPER, 0, 0, side / PAPER, 0, 0);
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

export function paintMusePicture(canvas: HTMLCanvasElement, strokes: readonly Stroke[], shown = 1): void {
  const context = canvas.getContext("2d");
  if (!context) return;
  clearPaper(context, canvas.width);
  const paths = strokes.map(smoothStroke);
  strokeShares(paths, shown).forEach((share, index) => paintPath(context, headOfPath(paths[index]!, share), INK, INK_WIDTH));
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
