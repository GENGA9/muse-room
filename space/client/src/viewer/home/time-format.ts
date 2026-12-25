// @ts-nocheck
const clockTime = new Intl.DateTimeFormat("ko-KR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const clockDate = new Intl.DateTimeFormat("ko-KR", { month: "long", day: "numeric", weekday: "long" });
const shortDate = new Intl.DateTimeFormat("ko-KR", { month: "numeric", day: "numeric" });

export const formatTime = (at: number | Date): string => clockTime.format(at);

export const formatDate = (at: number | Date): string => clockDate.format(at);

export function formatMoment(at: number, now = Date.now()): string {
  const isToday = new Date(at).toDateString() === new Date(now).toDateString();
  return isToday ? formatTime(at) : `${shortDate.format(at)} ${formatTime(at)}`;
}
