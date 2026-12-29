// @ts-nocheck
import type { CallRecord } from "./contract";
import { KOREAN_TEXTS, type Texts } from "./texts";

export interface ReportedCall extends CallRecord {
  title: string;
  matches: boolean | null;
}

const secondsText = (ms: number, { test }: Texts): string => test.seconds((ms / 1000).toFixed(1));

const clockText = (at: number): string => {
  const date = new Date(at);
  const two = (value: number) => String(value).padStart(2, "0");
  return `${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
};

const usageText = (used: number | null, readAt: number | null, { test }: Texts): string => (used === null || readAt === null ? test.usageUnknown : test.usage(used, clockText(readAt)));

export function middleAndSlowest(calls: readonly Pick<CallRecord, "status" | "ms">[]): { count: number; middle: number; slowest: number } | null {
  const times = calls.filter(({ status }) => status === "answered").map(({ ms }) => ms).sort((left, right) => left - right);
  if (times.length === 0) return null;
  const half = Math.floor(times.length / 2);
  return { count: times.length, middle: times.length % 2 ? times[half]! : (times[half - 1]! + times[half]!) / 2, slowest: times.at(-1)! };
}

export function describeCall(call: ReportedCall, texts: Texts = KOREAN_TEXTS): string {
  const { test } = texts;
  const seconds = (ms: number) => secondsText(ms, texts);
  const parts = [
    `${call.title} · ${test.routes[call.route]}`,
    `${test.statuses[call.status]} ${seconds(call.ms)}`,
    ...(call.openedMs === null ? [] : [test.opened(seconds(call.openedMs))]),
    ...(call.answer ? [test.answer(call.answer)] : []),
    ...(call.matches === null ? [] : [call.matches ? test.right : test.wrong]),
    ...(call.attempts > 1 ? [test.asked(call.attempts)] : []),
    ...(call.problem ? [test.error(texts.problem(call.problem))] : []),
    ...(call.stages ?? []).map(({ attempt, route, status, ms, problem, lateMs }) =>
      `${test.attempt(attempt)} ${test.routes[route]} ${test.statuses[status]} ${seconds(ms)}${problem ? ` (${texts.problem(problem)})` : ""}${lateMs === undefined ? "" : ` · ${test.late(seconds(lateMs))}`}`,
    ),
    test.used(usageText(call.usedBefore, call.usedBeforeAt, texts), usageText(call.usedAfter, call.usedAfterAt, texts)),
  ];
  return parts.join(" | ");
}

export function describeGroup(name: string, calls: readonly ReportedCall[], texts: Texts = KOREAN_TEXTS): string {
  const { test } = texts;
  const speed = middleAndSlowest(calls);
  const judged = calls.filter(({ matches }) => matches !== null);
  const hits = judged.length ? test.hits(judged.filter(({ matches }) => matches).length, judged.length) : "";
  return `${name}: ${speed ? test.speed(secondsText(speed.middle, texts), secondsText(speed.slowest, texts)) : test.noSpeed} ${test.successes(speed?.count ?? 0, calls.length, hits)}`;
}

export function describeReport(heading: string, groups: readonly { name: string; calls: readonly ReportedCall[] }[], texts: Texts = KOREAN_TEXTS): string {
  const shown = groups.filter(({ calls }) => calls.length > 0);
  return [heading, ...shown.map(({ name, calls }) => describeGroup(name, calls, texts)), "", ...shown.flatMap(({ calls }) => calls.map((call) => describeCall(call, texts)))].join("\n");
}
