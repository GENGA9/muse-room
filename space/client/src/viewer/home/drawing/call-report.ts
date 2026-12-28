// @ts-nocheck
import type { CallRecord, GuessRoute } from "./contract";

export interface ReportedCall extends CallRecord {
  title: string;
  matches: boolean | null;
}

export const ROUTE_NAMES: Readonly<Record<GuessRoute, string>> = { agent: "깨워서 묻기", inference: "바로 묻기" };
const STATUS_NAMES: Readonly<Record<CallRecord["status"], string>> = { answered: "성공", failed: "실패", timeout: "시간 넘김", stopped: "멈춤" };

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)}초`;

const clockText = (at: number): string => {
  const date = new Date(at);
  const two = (value: number) => String(value).padStart(2, "0");
  return `${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
};

const usageText = (used: number | null, readAt: number | null): string => (used === null || readAt === null ? "모름" : `${used}%(${clockText(readAt)} 갱신)`);

export function middleAndSlowest(calls: readonly Pick<CallRecord, "status" | "ms">[]): { count: number; middle: number; slowest: number } | null {
  const times = calls.filter(({ status }) => status === "answered").map(({ ms }) => ms).sort((left, right) => left - right);
  if (times.length === 0) return null;
  const half = Math.floor(times.length / 2);
  return { count: times.length, middle: times.length % 2 ? times[half]! : (times[half - 1]! + times[half]!) / 2, slowest: times.at(-1)! };
}

export function describeCall(call: ReportedCall): string {
  const parts = [
    `${call.title} · ${ROUTE_NAMES[call.route]}`,
    `${STATUS_NAMES[call.status]} ${seconds(call.ms)}`,
    ...(call.openedMs === null ? [] : [`그림 열기까지 ${seconds(call.openedMs)}`]),
    ...(call.answer ? [`답: ${call.answer}`] : []),
    ...(call.matches === null ? [] : [call.matches ? "맞음" : "틀림"]),
    ...(call.attempts > 1 ? [`${call.attempts}번 물음`] : []),
    ...(call.problem ? [`오류: ${call.problem}`] : []),
    ...(call.stages ?? []).map(({ attempt, route, status, ms, problem, lateMs }) =>
      `${attempt}차 ${ROUTE_NAMES[route]} ${STATUS_NAMES[status]} ${seconds(ms)}${problem ? ` (${problem})` : ""}${lateMs === undefined ? "" : ` · 늦게 도착 ${seconds(lateMs)}`}`,
    ),
    `사용량 ${usageText(call.usedBefore, call.usedBeforeAt)} → ${usageText(call.usedAfter, call.usedAfterAt)}`,
  ];
  return parts.join(" | ");
}

export function describeGroup(name: string, calls: readonly ReportedCall[]): string {
  const speed = middleAndSlowest(calls);
  const judged = calls.filter(({ matches }) => matches !== null);
  const hits = judged.length ? `, 맞음 ${judged.filter(({ matches }) => matches).length}/${judged.length}` : "";
  return `${name}: ${speed ? `보통 ${seconds(speed.middle)}, 가장 느림 ${seconds(speed.slowest)}` : "잰 값 없음"} (성공 ${speed?.count ?? 0}/${calls.length}${hits})`;
}

export function describeReport(heading: string, groups: readonly { name: string; calls: readonly ReportedCall[] }[]): string {
  const shown = groups.filter(({ calls }) => calls.length > 0);
  return [heading, ...shown.map(({ name, calls }) => describeGroup(name, calls)), "", ...shown.flatMap(({ calls }) => calls.map(describeCall))].join("\n");
}
