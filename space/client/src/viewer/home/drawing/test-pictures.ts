// @ts-nocheck
import type { Stroke } from "./contract";
import type { AnswerWord } from "./judge";

export interface TestPicture extends AnswerWord {
  strokes: readonly Stroke[];
}

function arc(centerX: number, centerY: number, radiusX: number, radiusY: number, from: number, to: number): number[] {
  const steps = Math.max(4, Math.round(Math.abs(to - from) / 30));
  return Array.from({ length: steps + 1 }, (_, step) => ((from + ((to - from) * step) / steps) * Math.PI) / 180).flatMap((angle) => [
    centerX + radiusX * Math.cos(angle),
    centerY + radiusY * Math.sin(angle),
  ]);
}

const ring = (centerX: number, centerY: number, radiusX: number, radiusY = radiusX): number[] => {
  const round = arc(centerX, centerY, radiusX, radiusY, 0, 360);
  return [...round.slice(0, -2), round[0]!, round[1]!];
};

const straight = (...points: number[]): number[] =>
  Array.from({ length: points.length / 2 }, (_, index) => [points[index * 2]!, points[index * 2 + 1]!]).flatMap((point, index, all) =>
    index === 0 || index === all.length - 1 ? point : [...point, ...point],
  );

export const TEST_PICTURES: readonly TestPicture[] = [
  {
    word: "집",
    accept: ["주택", "하우스", "오두막", "가정집", "작은 집"],
    strokes: [
      straight(24, 46, 24, 86, 76, 86, 76, 46),
      straight(16, 48, 50, 16, 84, 48, 16, 48),
      straight(43, 86, 43, 62, 57, 62, 57, 86),
      straight(30, 54, 40, 54, 40, 64, 30, 64, 30, 54),
      straight(60, 54, 70, 54, 70, 64, 60, 64, 60, 54),
      straight(64, 29, 64, 17, 72, 17, 72, 37),
    ],
  },
  {
    word: "물고기",
    accept: ["생선", "금붕어", "열대어", "피쉬"],
    strokes: [ring(44, 50, 28, 17), straight(71, 50, 90, 34, 90, 66, 71, 50), ring(28, 45, 2.5), arc(36, 50, 7, 13, -70, 70), arc(18, 56, 8, 5, 10, 80), straight(40, 33, 52, 22, 58, 35)],
  },
  {
    word: "시계",
    accept: ["벽시계", "손목시계", "알람시계", "탁상시계", "괘종시계", "자명종"],
    strokes: [ring(50, 50, 36), straight(50, 50, 50, 26), straight(50, 50, 67, 58), straight(50, 17, 50, 22), straight(83, 50, 78, 50), straight(50, 83, 50, 78), straight(17, 50, 22, 50), ring(50, 50, 1.5)],
  },
  {
    word: "안경",
    accept: ["돋보기안경", "안경테", "동그란 안경", "선글라스"],
    strokes: [ring(30, 52, 17), ring(70, 52, 17), arc(50, 50, 4, 5, 180, 360), [13, 48, 8, 42, 6, 36], [87, 48, 92, 42, 94, 36]],
  },
  {
    word: "나무",
    accept: ["큰 나무", "나무 한 그루", "트리"],
    strokes: [
      [30, 58, 16, 50, 18, 34, 32, 30, 38, 15, 56, 13, 66, 26, 82, 32, 83, 48, 70, 58, 50, 60, 30, 58],
      [44, 59, 44, 72, 38, 90],
      [57, 59, 57, 72, 63, 90],
      straight(26, 90, 76, 90),
      [50, 60, 50, 48, 42, 42],
      [50, 50, 58, 42],
    ],
  },
];
