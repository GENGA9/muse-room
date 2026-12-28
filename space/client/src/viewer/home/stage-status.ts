// @ts-nocheck
import type { ClipVitals, FileDetour, FileWay, PartBuffer, ShowRecord, ShowSupply, StallCount } from "./clip-player";
import type { DetourKind, FileOrigin, ReadFailure } from "./clip-supply";
import { describeJoining, describeSource, describeStalls } from "./show-words";
import type { GreetingEnd } from "./welcome";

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

const FILE_WAYS: Readonly<Record<FileWay, string>> = { whole: "통째로 받기", direct: "바로 재생", cutOff: "통째로 받다 실패" };

const DETOURS: Readonly<Record<DetourKind, string>> = {
  elsewhere: "방과 다른 곳의 영상이라 받지 않음",
  unreadable: "영상 파일을 읽지 못함",
  cutOff: "영상을 받다가 끊김",
  broken: "받은 영상을 기기가 열지 못함",
  stalled: "받은 영상이 오래 멈춰 다시 연결함",
};

const nameOf = (file: string): string => file.replace(/\.\w+$/, "");

const describeDetour = ({ file, kind, detail }: FileDetour): string => `${nameOf(file)}: ${DETOURS[kind]}${detail ? `(${detail})` : ""}`;

export function describeVitals({ file, paused, readyState, quietMs, refusal, files, bytes, way, attached, running, address, held, detours }: ClipVitals, visit: number | null, greetings: number, last: LastGreeting | null = null): string {
  return [
    `앞 영상 ${file === null ? "없음" : nameOf(file)}`,
    ...(held === undefined ? [] : [describeSource(held)]),
    paused ? "멈춤" : "재생 중",
    `준비 ${readyState}/4`,
    `새 화면 ${quietMs === null ? "아직 없음" : `${(quietMs / 1000).toFixed(1)}초 전`}`,
    `재생 거부 ${refusal ?? "없음"}`,
    `받은 파일 ${files}개 ${(bytes / 1_000_000).toFixed(1)}MB`,
    `${FILE_WAYS[way]}(붙은 영상 ${attached}·재생 ${running})`,
    ...(detours ? [`주소로 돌아간 영상 ${detours.map(describeDetour).join(", ")}`] : []),
    ...(visit === null ? [] : [`방 ${visit}번째`]),
    describeGreetings(greetings),
    ...(last === null ? [] : describeLastGreeting(last)),
    ...(address ? [describeOrigin(address)] : []),
  ].join(" · ");
}

export interface LastGreeting {
  end: GreetingEnd | null;
  show: ShowRecord | null;
  before?: ShowRecord | null;
}

const inSeconds = (ms: number): string => `${(ms / 1000).toFixed(1)}초`;

const describeOrigin = ({ scheme, own }: FileOrigin): string => `영상 주소 ${scheme}(${own ? "방과 같은 곳" : "방과 다른 곳"})`;

function describeEnd({ end, show }: LastGreeting): string {
  if (end) return `${end.seated ? "앉아서 말함" : "멈춤"}(${end.reason})`;
  if (show?.finished) return "끝까지 재생";
  return show?.running ? "재생 중" : "중간에 바뀜";
}

function describePart({ seconds, duration, whole }: PartBuffer): string {
  if (whole) return "전부";
  return `${seconds.toFixed(1)}/${duration === null ? "?" : duration.toFixed(1)}초`;
}

const describeStall = ({ times, ms }: StallCount): string => (times === 0 ? "없음" : `${times}번 ${inSeconds(ms)}`);

function describeSupply({ cut, prepared, starved, choked }: ShowSupply): string[] {
  return [
    cut ? "휴대폰용 영상" : "원본 영상",
    `시작 때 받아 둔 것 ${prepared.map(describePart).join("+")}`,
    `데이터가 모자라 멈춤 ${describeStall(starved)}`,
    `데이터가 있는데 멈춤 ${describeStall(choked)}`,
  ];
}

const isUnderway = ({ end, show }: LastGreeting): boolean => end === null && (show === null || (show.running && !show.finished));

function describeLastGreeting(last: LastGreeting): string[] {
  const { before } = last;
  const lines = describeGreeting(last);
  if (!isUnderway(last)) return lines;
  const elapsed = last.show?.elapsedMs;
  return [
    ...lines,
    ...(elapsed === undefined ? [] : [`아직 끝나지 않은 값(시작 ${inSeconds(elapsed)} 뒤)`]),
    ...(before ? ["그 앞 인사", ...describeGreeting({ end: null, show: before }).map((line) => line.replace("마지막 인사 ", ""))] : []),
  ];
}

function describeGreeting(last: LastGreeting): string[] {
  const { show } = last;
  return [
    `마지막 인사 ${describeEnd(last)}`,
    ...(show === null ? [] : [
      `첫 화면 ${show.firstPictureMs === null ? "없음" : inSeconds(show.firstPictureMs)}`,
      `그린 화면 ${show.drawn}장${show.dropped === null ? "" : `(버림 ${show.dropped})`}`,
      `가장 긴 멈춤 ${inSeconds(show.longestStillMs)}`,
      `따라잡기 ${show.seeks}번`,
      `시계 멈춤 ${inSeconds(show.clockStoppedMs)}`,
      `처리 막힘 ${inSeconds(show.longestBlockMs)}`,
      `연결 영상 ${show.connected}개`,
      ...(show.supply ? describeSupply(show.supply) : []),
      ...(show.held === undefined ? [] : [describeSource(show.held)]),
      ...describeJoining(show),
      ...describeStalls(show),
    ]),
  ];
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
