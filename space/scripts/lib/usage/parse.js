const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const PAST_GRACE = HOUR;
const FUTURE_LIMIT = 8 * DAY;
const MAX_PERCENT = 10_000;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const ZONE_HOURS = { KST: 9, UTC: 0, GMT: 0 };
const USAGE_LINE = /^[^\S\r\n]*Usage:[^\S\r\n]*(\d+(?:\.\d+)?)[^\S\r\n]*%[^\S\r\n]+of\b[^\r\n]*\blimit\b/im;
const RESET_LINE = /\bresets[^\S\r\n]+([^\r\n]+)/i;
const RESET_MOMENT = /^(?:on\s+)?([A-Za-z]{3,9})\.?\s+(\d{1,2})\s+at\s+(\d{1,2}):(\d{2})\s*([AaPp][Mm])?(?:\s+([A-Za-z]{2,5}(?:[+-]\d{1,2}(?::\d{2})?)?))?\.?$/;

function parseUsed(text) {
  const match = USAGE_LINE.exec(text);
  const used = match ? Number(match[1]) : Number.NaN;
  return Number.isFinite(used) && used <= MAX_PERCENT ? used : null;
}

function clockHour(hour, half) {
  if (!half) return hour <= 23 ? hour : null;
  if (hour < 1 || hour > 12) return null;
  return (hour % 12) + (half.toLowerCase() === "pm" ? 12 : 0);
}

function nextMoment({ month, day, hour, minute, zoneHours }, now) {
  const year = new Date(now + zoneHours * HOUR).getUTCFullYear();
  return [year - 1, year, year + 1]
    .map((candidate) => {
      const local = Date.UTC(candidate, month, day, hour, minute);
      const check = new Date(local);
      return check.getUTCMonth() === month && check.getUTCDate() === day ? local - zoneHours * HOUR : null;
    })
    .find((at) => at !== null && at >= now - PAST_GRACE) ?? null;
}

function parseReset(text, now) {
  const unread = { resetsAt: null, resetsLabel: null };
  const line = RESET_LINE.exec(text)?.[1].trim();
  const match = line ? RESET_MOMENT.exec(line) : null;
  if (!match) return unread;
  const [, monthName, dayText, hourText, minuteText, half, zone] = match;
  const month = MONTHS.indexOf(monthName.slice(0, 3).toLowerCase());
  const day = Number(dayText);
  const hour = clockHour(Number(hourText), half);
  const minute = Number(minuteText);
  if (month < 0 || day < 1 || day > 31 || hour === null || minute > 59) return unread;
  const label = line.replace(/\.$/, "");
  const zoneHours = ZONE_HOURS[zone?.toUpperCase()];
  if (zoneHours === undefined) return { resetsAt: null, resetsLabel: label };
  const at = nextMoment({ month, day, hour, minute, zoneHours }, now);
  if (at === null || at > now + FUTURE_LIMIT) return { resetsAt: null, resetsLabel: label };
  return { resetsAt: at, resetsLabel: null };
}

export function parseStatus(output, now) {
  return { used: parseUsed(output), ...parseReset(output, now) };
}
