// @ts-nocheck
import type { ClipVitals } from "./clip-player";
import type { ReadFailure } from "./clip-supply";

export type StageStatus =
  | { kind: "loading"; retrying: boolean }
  | { kind: "playing"; clips: string[]; substitute: ReadFailure | null }
  | { kind: "still"; reducedMotion: boolean }
  | { kind: "maid"; name: string; reducedMotion: boolean }
  | { kind: "blocked" }
  | { kind: "missing"; failure: ReadFailure | null };

const NOT_INSTALLED = "영상이 아직 설치되지 않았습니다.";
const UNREADABLE = "영상을 불러오지 못했습니다.";

export interface StageDescription {
  summary: string;
  detail: string | null;
}

export function addSubstitute(known: ReadFailure | null, { code, tag }: ReadFailure): ReadFailure {
  const tags = new Set([...(known?.tag?.split("·") ?? []), ...(tag ? [tag] : [])]);
  return { code, tag: [...tags].sort().join("·") || null };
}

function describeFailure({ code, tag }: ReadFailure): string {
  return `(${[`오류 ${code || "알 수 없음"}`, tag].filter(Boolean).join(", ")})`;
}

export function describeStage(status: StageStatus): StageDescription {
  switch (status.kind) {
    case "loading":
      return { summary: status.retrying ? "다시 불러오는 중" : "불러오는 중", detail: null };
    case "playing": {
      const clips = `영상: ${status.clips.join(", ")}`;
      return status.substitute
        ? { summary: "움직이는 중 · 일부 영상은 다른 방식으로 보여 줍니다.", detail: `${clips} ${describeFailure(status.substitute)}` }
        : { summary: "움직이는 중", detail: clips };
    }
    case "still":
      return { summary: status.reducedMotion ? "멈춘 그림 (기기의 동작 줄이기가 켜져 있습니다.)" : "멈춘 그림", detail: null };
    case "maid":
      return {
        summary: `‘${status.name}’ 그림을 보여 주는 중${status.reducedMotion ? " (기기의 동작 줄이기가 켜져 있습니다.)" : ""}`,
        detail: null,
      };
    case "blocked":
      return { summary: "자동 재생이 막혔습니다. 화면을 한 번 누르면 움직입니다.", detail: null };
    case "missing":
      return status.failure
        ? { summary: UNREADABLE, detail: describeFailure(status.failure) }
        : { summary: NOT_INSTALLED, detail: null };
  }
}

export function describeGreetings(count: number): string {
  return count === 0 ? "인사 안 함" : `인사 ${count}번`;
}

export function describeVitals({ file, paused, readyState, quietMs, refusal, files, bytes }: ClipVitals, visit: number | null, greetings: number): string {
  return [
    `앞 영상 ${file?.replace(/\.\w+$/, "") ?? "없음"}`,
    paused ? "멈춤" : "재생 중",
    `준비 ${readyState}/4`,
    `새 화면 ${quietMs === null ? "아직 없음" : `${(quietMs / 1000).toFixed(1)}초 전`}`,
    `재생 거부 ${refusal ?? "없음"}`,
    `받은 파일 ${files}개 ${(bytes / 1_000_000).toFixed(1)}MB`,
    ...(visit === null ? [] : [`방 ${visit}번째`]),
    describeGreetings(greetings),
  ].join(" · ");
}

export function stageNotice(status: StageStatus): string | null {
  switch (status.kind) {
    case "loading":
      return status.retrying ? "영상을 다시 불러오는 중" : null;
    case "blocked":
      return "화면을 누르면 영상이 재생됩니다";
    case "missing":
      return status.failure ? UNREADABLE : NOT_INSTALLED;
    default:
      return null;
  }
}
