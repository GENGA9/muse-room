// @ts-nocheck
import { PALETTE } from "./contract";
import type { Point } from "./strokes";

export interface Pen {
  color: string;
  width: number;
  erasing: boolean;
}

export interface SketchStroke extends Pen {
  points: Point[];
}

type Step = { kind: "stroke"; stroke: SketchStroke } | { kind: "clear" };

export const PEN_COLORS: readonly { name: string; color: string }[] = PALETTE.map(({ label, color }) => ({ name: label, color }));
export const PEN_WIDTHS: readonly { name: string; width: number }[] = [
  { name: "가늘게", width: 1.2 },
  { name: "보통", width: 2.4 },
  { name: "굵게", width: 5 },
];
const ERASER_SCALE = 3;
const PAPER_COLOR = "#ffffff";

export class Sketch {
  private steps: Step[] = [];
  revision = 0;

  get strokes(): readonly SketchStroke[] {
    const cleared = this.steps.reduce((latest, { kind }, index) => (kind === "clear" ? index : latest), -1);
    return this.steps.slice(cleared + 1).flatMap((step) => (step.kind === "stroke" ? [step.stroke] : []));
  }

  get hasInk(): boolean {
    return this.strokes.some(({ erasing, color }) => !erasing && color !== PAPER_COLOR);
  }

  get canUndo(): boolean {
    return this.steps.length > 0;
  }

  begin(pen: Pen, point: Point): SketchStroke {
    const stroke: SketchStroke = {
      ...pen,
      color: pen.erasing ? PAPER_COLOR : pen.color,
      width: pen.erasing ? pen.width * ERASER_SCALE : pen.width,
      points: [point],
    };
    this.steps.push({ kind: "stroke", stroke });
    this.revision += 1;
    return stroke;
  }

  undo(): void {
    if (this.steps.pop()) this.revision += 1;
  }

  clear(): void {
    if (this.strokes.length === 0) return;
    this.steps.push({ kind: "clear" });
    this.revision += 1;
  }

  reset(): void {
    this.steps = [];
    this.revision += 1;
  }
}
