// @ts-nocheck
import type { ShowRecord } from "./clip-player";
import type { ClipPart } from "./clip-scene";
import type { ReelLoss } from "./reel-supply";
import type { Moment, StallEnd, StallNote } from "./show-journal";

const MOST_TOLD = 5;
const TOLD_FROM_MS = 100;

const PARTS: Readonly<Record<ClipPart, string>> = { enter: "일어서기", main: "절", exit: "앉기" };

const MOMENTS: Readonly<Record<Moment, string>> = {
  part: "다음 부분으로 넘어감",
  voice: "목소리 시작",
  pause: "재생이 저절로 멈춤",
  waiting: "기기가 기다린다고 알림",
  stalled: "받기가 멈췄다고 알림",
  seek: "위치 옮김",
  play: "다시 재생 명령",
  kick: "껐다 켬",
};

const ENDS: Readonly<Record<StallEnd, string>> = {
  self: "저절로 풀림",
  play: "다시 재생하니 풀림",
  kick: "껐다 켜니 풀림",
  seek: "위치를 옮기니 풀림",
  cut: "안 풀린 채 끝남",
};

const LOSSES: Readonly<Record<ReelLoss, string>> = {
  unreadable: "영상 파일을 읽지 못함",
  cutOff: "영상을 받다가 끊김",
  unjoinable: "영상을 잇지 못함",
  unplayable: "이은 영상을 기기가 열지 못함",
};

function describeStall({ part, seconds, ms, starved, near, ended, tries, attached }: StallNote): string {
  return [
    `${PARTS[part]} ${seconds.toFixed(1)}초에서 ${(ms / 1000).toFixed(1)}초`,
    near.length === 0 ? "그때 한 일 없음" : near.map((moment) => MOMENTS[moment]).join("+"),
    ended === "self" && tries > 0 ? `${ENDS.self}(다시 재생 ${tries}번은 소용없음)` : ENDS[ended],
    `영상 ${attached}개`,
    ...(starved ? ["데이터 모자람"] : []),
  ].join(", ");
}

export const describeSource = (held: boolean): string => (held ? "통째로 받은 영상으로 재생" : "주소로 바로 재생");

export function describeJoining({ joined, joinLoss }: Pick<ShowRecord, "joined" | "joinLoss">): string[] {
  if (joined === undefined) return [];
  if (joined) return ["한 영상으로 이어 재생"];
  return [`부분마다 다른 영상${joinLoss ? `(이어 재생 못 함: ${LOSSES[joinLoss]})` : ""}`];
}

export function describeStalls({ stalls }: Pick<ShowRecord, "stalls">): string[] {
  const told = (stalls ?? []).filter(({ ms }) => ms >= TOLD_FROM_MS);
  if (told.length === 0) return [];
  const longest = new Set([...told].sort((one, other) => other.ms - one.ms).slice(0, MOST_TOLD));
  const lines = told.filter((stall) => longest.has(stall)).map((stall, index) => `멈춤${index + 1}: ${describeStall(stall)}`);
  return told.length > MOST_TOLD ? [...lines, `그 밖에 짧은 멈춤 ${told.length - MOST_TOLD}번`] : lines;
}
