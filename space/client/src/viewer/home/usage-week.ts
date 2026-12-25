// @ts-nocheck
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
export const DAY_MS = 24 * HOUR;
const WEEK_MS = 7 * DAY_MS;
const SAME_RESET_MS = 12 * HOUR;
const PREVIOUS_RESET_REACH_MS = 10 * DAY_MS;
const BOUNDARY_REACH_MS = 90 * MINUTE;
const FINAL_REACH_MS = 3 * HOUR;
const COMFORTABLE_LEAD = 2;
const SLIGHT_LEAD = 15;

export interface UsageSample {
  at: number;
  used: number;
  resetsAt: number | null;
}

export interface UsageState {
  supported: boolean;
  used: number | null;
  resetsAt: number | null;
  resetsLabel: string | null;
  readAt: number | null;
  problem: "failed" | "unreadable" | "expired" | null;
  reading: boolean;
  refreshableAt: number;
  now: number;
  samples: UsageSample[];
}

export interface AutoUsage {
  used: number;
  remaining: number;
  resetsAt: number | null;
  resetsLabel: string | null;
  readAt: number;
}

export interface UsageDay {
  start: number;
  end: number;
  phase: "past" | "today" | "future";
  used: number | null;
}

export interface Pace {
  level: "spent" | "comfortable" | "slight" | "fast";
  evenRemaining: number;
}

const tenth = (value: number): number => Math.round(value * 10) / 10;

export const remainingOf = (used: number): number => tenth(Math.min(100, Math.max(0, 100 - used)));

export function autoUsage(state: UsageState | null, now: number): AutoUsage | null {
  if (!state?.supported || state.used === null || state.readAt === null) return null;
  const { used, resetsAt, resetsLabel, readAt } = state;
  if (resetsAt !== null && now >= resetsAt && readAt < resetsAt) return null;
  return { used, remaining: remainingOf(used), resetsAt, resetsLabel, readAt };
}

export function paceOf(used: number, resetsAt: number | null, now: number): Pace | null {
  if (resetsAt === null) return null;
  const elapsed = (now - (resetsAt - WEEK_MS)) / WEEK_MS;
  if (elapsed < 0 || elapsed > 1) return null;
  const lead = used - elapsed * 100;
  const level = used >= 100 ? "spent" : lead <= COMFORTABLE_LEAD ? "comfortable" : lead <= SLIGHT_LEAD ? "slight" : "fast";
  return { level, evenRemaining: (1 - elapsed) * 100 };
}

function samplesOfWeek(samples: readonly UsageSample[], resetsAt: number): UsageSample[] {
  const week = samples
    .filter((sample) => sample.resetsAt === null
      ? sample.at > resetsAt - WEEK_MS && sample.at <= resetsAt
      : Math.abs(sample.resetsAt - resetsAt) < SAME_RESET_MS)
    .filter((sample) => sample.at >= resetsAt - WEEK_MS)
    .sort((left, right) => left.at - right.at);
  const lastDrop = week.reduce((found, sample, index) => (index > 0 && sample.used < week[index - 1].used ? index : found), 0);
  return week.slice(lastDrop);
}

function valueAt(week: readonly UsageSample[], boundary: number, weekStart: number): number | null {
  if (boundary <= weekStart) return 0;
  const before = week.filter((sample) => sample.at <= boundary).at(-1);
  const after = week.find((sample) => sample.at > boundary);
  if (before && boundary - before.at <= BOUNDARY_REACH_MS) return before.used;
  if (after && after.at - boundary <= BOUNDARY_REACH_MS) return after.used;
  return before && after && before.used === after.used ? before.used : null;
}

export function weekDays(samples: readonly UsageSample[], resetsAt: number, now: number): UsageDay[] {
  const weekStart = resetsAt - WEEK_MS;
  const week = samplesOfWeek(samples, resetsAt);
  const latest = week.at(-1);
  return Array.from({ length: 7 }, (_, index) => {
    const start = weekStart + index * DAY_MS;
    const end = start + DAY_MS;
    const phase = now < start ? "future" : now < end ? "today" : "past";
    if (phase === "future") return { start, end, phase, used: null };
    const from = valueAt(week, start, weekStart);
    const to = phase === "past"
      ? valueAt(week, end, weekStart)
      : latest && now - latest.at <= BOUNDARY_REACH_MS ? latest.used : null;
    const used = from === null || to === null || to < from ? null : tenth(to - from);
    return { start, end, phase, used };
  });
}

export function lastWeek(samples: readonly UsageSample[], resetsAt: number): { used: number; final: boolean } | null {
  const earlier = samples.filter((sample) => sample.resetsAt !== null &&
    sample.resetsAt <= resetsAt - SAME_RESET_MS && sample.resetsAt >= resetsAt - PREVIOUS_RESET_REACH_MS);
  if (!earlier.length) return null;
  const previousReset = Math.max(...earlier.map((sample) => sample.resetsAt as number));
  const week = samplesOfWeek(samples.filter((sample) => sample.resetsAt !== null), previousReset);
  const last = week.at(-1);
  return last ? { used: last.used, final: previousReset - last.at <= FINAL_REACH_MS } : null;
}

const resetDay = new Intl.DateTimeFormat("ko-KR", { month: "long", day: "numeric", weekday: "short" });
const clock = new Intl.DateTimeFormat("ko-KR", { hour: "numeric", minute: "2-digit", hour12: true });
const weekday = new Intl.DateTimeFormat("ko-KR", { weekday: "short" });

export const percentText = (value: number): string => `${tenth(value)}%`;

export const weekdayText = (at: number): string => weekday.format(at);

export const clockText = (at: number): string => clock.format(at);

export const longMoment = (at: number): string => `${resetDay.format(at)} ${clock.format(at)}`;

export const resetShort = (resetsAt: number): string => `${new Date(resetsAt).getDate()}일 ${clock.format(resetsAt)} 초기화`;

export function resetPhrase(resetsAt: number | null, resetsLabel: string | null): string {
  if (resetsAt !== null) return resetShort(resetsAt);
  return resetsLabel ? `${resetsLabel} 초기화` : "초기화 시각 읽지 못함";
}

export function countdownText(resetsAt: number, now: number): string {
  const minutes = Math.floor((resetsAt - now) / MINUTE);
  if (minutes < 1) return "곧 초기화";
  const days = Math.floor(minutes / (24 * 60));
  const hours = Math.floor(minutes / 60) % 24;
  if (days) return `${days}일 ${hours}시간 뒤 초기화`;
  return hours ? `${hours}시간 ${minutes % 60}분 뒤 초기화` : `${minutes}분 뒤 초기화`;
}

export const dayUsedText = (used: number): string => (used > 0 ? percentText(used) : "1% 미만");
