// @ts-nocheck
import { paintedStroke, ROUNDS_PER_GAME, type DrawingRound, type Stroke } from "./contract.js";
import { INK_WIDTH } from "./stroke-geometry.js";
import { LOOKS } from "./muse-look.js";

export type MuseMaterial = keyof typeof LOOKS;

const materials = Object.keys(LOOKS) as MuseMaterial[];
let orders: MuseMaterial[][] = [[]];
for (let i = 0; i < ROUNDS_PER_GAME / 2; i++) {
  orders = orders.flatMap((order) => materials.filter((material) => material !== order.at(-1)).map((material) => [...order, material]));
}
const completeOrders = orders.filter((order) => new Set(order).size === materials.length);

function hash(text: string): number {
  let value = 2166136261;
  for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 16777619);
  value = Math.imul(value ^ (value >>> 16), 0x85ebca6b);
  return (value ^ (value >>> 13)) >>> 0;
}

export function materialForTurn(gameId: string, position: number, earlierVoids = 0): MuseMaterial {
  const order = completeOrders[hash(gameId) % completeOrders.length]!;
  return order[position / 2 - 1 - earlierVoids]!;
}

export function museVoidsBefore(rounds: readonly Pick<DrawingRound, "position" | "drawer" | "outcome">[], position: number): number {
  return rounds.filter((round) => round.position < position && round.drawer === "muse" && round.outcome === "void").length;
}

export function materialForStrokes(strokes: readonly Stroke[]): MuseMaterial {
  const signature = strokes.map((stroke) => {
    const { points, color, width, fill } = paintedStroke(stroke);
    return [points, color ?? "black", width ?? INK_WIDTH, fill ?? null];
  });
  return materials[hash(JSON.stringify(signature)) % materials.length]!;
}
