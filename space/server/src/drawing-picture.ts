import { PICTURE_LIMITS } from "./drawing-prompt";

function strokeLength(stroke: readonly number[]): number {
  let length = 0;
  for (let at = 2; at + 1 < stroke.length; at += 2) length += Math.hypot(stroke[at]! - stroke[at - 2]!, stroke[at + 1]! - stroke[at - 1]!);
  return length;
}

function strokeProblems(stroke: readonly number[], name: string): string[] {
  const { minPoints, maxPoints, size, shortestStroke } = PICTURE_LIMITS;
  if (stroke.length % 2 !== 0) return [`${name}: x와 y가 짝이 맞지 않습니다.`];
  const points = stroke.length / 2;
  if (points < minPoints || points > maxPoints) return [`${name}: 점은 ${minPoints}~${maxPoints}개여야 합니다(지금 ${points}개).`];
  if (stroke.some((value) => !Number.isFinite(value) || value < 0 || value > size)) return [`${name}: 좌표는 0~${size} 사이여야 합니다.`];
  return strokeLength(stroke) < shortestStroke ? [`${name}: 획이 너무 짧습니다.`] : [];
}

export function pictureProblems(strokes: readonly (readonly number[])[], name = "그림"): string[] {
  const { minStrokes, maxStrokes, shortestPicture, smallestSpan } = PICTURE_LIMITS;
  if (strokes.length < minStrokes || strokes.length > maxStrokes) {
    return [`${name}: 획은 ${minStrokes}~${maxStrokes}개여야 합니다(지금 ${strokes.length}개).`];
  }
  const problems = strokes.flatMap((stroke, index) => strokeProblems(stroke, `${name}의 획 ${index + 1}`));
  if (problems.length) return problems;
  const xs = strokes.flatMap((stroke) => stroke.filter((_, at) => at % 2 === 0));
  const ys = strokes.flatMap((stroke) => stroke.filter((_, at) => at % 2 === 1));
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  if (span < smallestSpan) return [`${name}: 그림이 너무 작습니다. 종이 가운데에 크게 그리세요.`];
  const length = strokes.reduce((sum, stroke) => sum + strokeLength(stroke), 0);
  return length < shortestPicture ? [`${name}: 선이 너무 짧습니다. 윤곽을 더 그리세요.`] : [];
}
