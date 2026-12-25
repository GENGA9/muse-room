// @ts-nocheck
import type { ReadFailure } from "./clip-supply";

export type StageStatus =
  | { kind: "loading"; retrying: boolean }
  | { kind: "playing"; clips: string[]; substitute: ReadFailure | null }
  | { kind: "still"; reducedMotion: boolean }
  | { kind: "blocked" }
  | { kind: "missing"; failure: ReadFailure | null };

const NOT_INSTALLED = "영상이 설치되지 않음";

export function addSubstitute(known: ReadFailure | null, { code, tag }: ReadFailure): ReadFailure {
  const tags = new Set([...(known?.tag?.split("·") ?? []), ...(tag ? [tag] : [])]);
  return { code, tag: [...tags].sort().join("·") || null };
}

function describeFailure({ code, tag }: ReadFailure): string {
  return `(${[`오류 ${code || "알 수 없음"}`, tag].filter(Boolean).join(", ")})`;
}

export function describeStage(status: StageStatus): string {
  switch (status.kind) {
    case "loading":
      return status.retrying ? "다시 불러오는 중" : "불러오는 중";
    case "playing": {
      const playing = `재생 중 (${status.clips.join(", ")})`;
      return status.substitute ? `${playing} · 대체 재생 사용 ${describeFailure(status.substitute)}` : playing;
    }
    case "still":
      return status.reducedMotion ? "정지 그림 (기기의 동작 줄이기 설정)" : "정지 그림";
    case "blocked":
      return "자동 재생이 막힘 (화면을 한 번 누르면 재생)";
    case "missing":
      return status.failure ? `파일을 읽지 못함 ${describeFailure(status.failure)}` : NOT_INSTALLED;
  }
}

export function stageNotice(status: StageStatus): string | null {
  switch (status.kind) {
    case "loading":
      return status.retrying ? "영상을 다시 불러오는 중" : null;
    case "blocked":
      return "화면을 누르면 영상이 재생됩니다";
    case "missing":
      return status.failure ? `영상 파일을 읽지 못함 ${describeFailure(status.failure)}` : NOT_INSTALLED;
    default:
      return null;
  }
}
