import { AppError } from "../home-apps.js";

export const DEFAULT_CATEGORY = "uncategorized";
export const BASE_CATEGORIES = [
  [DEFAULT_CATEGORY, "미분류"], ["food", "식비"], ["shopping", "쇼핑"],
  ["transport", "교통"], ["home", "주거·생활"], ["subscription", "구독"],
  ["income", "급여·수입"], ["other", "기타"],
].map(([id, name]) => ({ id, name }));

const currencies = new Set(Intl.supportedValuesOf("currency"));
const scales = new Map();

export function check(condition, message) {
  if (!condition) throw new AppError(400, message);
}

export function todayIn(clock, zone) {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: zone, calendar: "gregory", numberingSystem: "latn",
    year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(clock());
  const fields = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return fields.year.padStart(4, "0") + "-" + fields.month + "-" + fields.day;
}

export function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < "1900-01-01") return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
}

export function shiftDate(date, months, day = 1) {
  const index = Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1 + months;
  const year = Math.floor(index / 12);
  const month = index % 12 + 1;
  if (year < 1900 || year > 9999) return null;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return String(year) + "-" + String(month).padStart(2, "0") + "-" + String(Math.min(last, day)).padStart(2, "0");
}

export function daysUntil(date, today) {
  return (Date.parse(date) - Date.parse(today)) / 86_400_000;
}

export function currencyCode(value) {
  check(typeof value === "string" && currencies.has(value), "지원하는 통화의 세 글자 코드가 필요합니다.");
  return value;
}

function scale(currency) {
  if (!scales.has(currency)) {
    scales.set(currency, new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits);
  }
  return scales.get(currency);
}

export function amountMinor(amount, currency) {
  const digits = scale(currencyCode(currency));
  check(typeof amount === "string" && /^\d{1,16}(?:\.\d{1,4})?$/.test(amount), "금액은 양의 숫자로 입력해 주세요.");
  const [whole, fraction = ""] = amount.split(".");
  check(fraction.length <= digits, "통화의 최소 단위에 맞춰 금액을 입력해 주세요.");
  const value = Number(whole + fraction.padEnd(digits, "0"));
  check(Number.isSafeInteger(value) && value > 0, "금액의 범위를 확인해 주세요.");
  return value;
}

export function decimal(minor, currency) {
  const digits = scale(currency);
  const value = String(minor).padStart(digits + 1, "0");
  return digits ? value.slice(0, -digits) + "." + value.slice(-digits) : value;
}

function hasCardNumber(value) {
  const runs = value.normalize("NFKC").match(/\d(?:[\s\p{Pd}\u2212]*\d)*/gu) ?? [];
  return runs.some((run) => {
    const digits = run.replace(/\D/g, "");
    if (digits.length < 13 || digits.length > 19) return false;
    const sum = [...digits].reduce((total, digit, index) => {
      const doubled = Number(digit) * ((digits.length - index) % 2 === 0 ? 2 : 1);
      return total + (doubled > 9 ? doubled - 9 : doubled);
    }, 0);
    return sum % 10 === 0;
  });
}

export function text(value, max, required = false) {
  check(typeof value === "string" && value.length <= max, "글자 수나 입력 형식을 확인해 주세요.");
  check(!hasCardNumber(value), "카드번호로 보이는 숫자가 있습니다. 해당 숫자를 지운 뒤 저장해 주세요.");
  const trimmed = value.trim();
  check(!required || trimmed, "필수 항목을 입력해 주세요.");
  return trimmed;
}

const blank = (value) => value === undefined || value === null || value === "";

export function categoryId(id, categories) {
  const value = blank(id) ? DEFAULT_CATEGORY : id;
  check(typeof value === "string" && categories.some((category) => category.id === value), "분류를 다시 선택해 주세요.");
  return value;
}

export function transaction(input, today, categories, draft = false) {
  check(input && typeof input === "object" && !Array.isArray(input), "거래 입력이 올바르지 않습니다.");
  const date = blank(input.date) ? (draft ? null : today) : input.date;
  check(date === null || validDate(date), "거래 날짜를 확인해 주세요.");
  const currency = blank(input.currency) ? (draft ? null : "KRW") : input.currency;
  if (currency !== null) currencyCode(currency);
  const kind = blank(input.kind) ? (draft ? null : "expense") : input.kind;
  check(kind === null || kind === "expense" || kind === "income", "지출 또는 수입을 선택해 주세요.");
  const amount = blank(input.amount) ? null : input.amount;
  check(amount === null ? draft : currency !== null, "금액과 통화를 확인해 주세요.");
  return {
    date, currency, kind, amountMinor: amount === null ? null : amountMinor(amount, currency),
    category: categoryId(input.category, categories),
    title: text(input.title ?? "", 160, !draft), method: text(input.method ?? "", 80), note: text(input.note ?? "", 500),
  };
}

export function subscription(input, previous) {
  const currency = currencyCode(blank(input.currency) ? "KRW" : input.currency);
  const { date, months, remindDays = 3, ending = false } = input;
  check(validDate(date), "다음 결제일을 확인해 주세요.");
  check(Number.isInteger(months) && months >= 1 && months <= 120, "결제 주기는 1~120개월입니다.");
  check(Number.isInteger(remindDays) && remindDays >= 0 && remindDays <= 365, "알림은 0~365일 전에 설정할 수 있습니다.");
  check(typeof ending === "boolean", "해지 예정 상태를 확인해 주세요.");
  const sameDate = previous?.date === date;
  return {
    name: text(input.name ?? "", 120, true), currency, amountMinor: amountMinor(input.amount, currency),
    date, months, remindDays, ending,
    anchor: sameDate ? previous.anchor : Number(date.slice(-2)),
    notifiedFor: sameDate ? previous.notifiedFor : null,
  };
}

function csvCell(value) {
  let cell = String(value ?? "");
  if (/^[\s\uFEFF]*[=+\-@]/u.test(cell) || /^[\t\r\n]/.test(cell)) cell = "'" + cell;
  return '"' + cell.replaceAll('"', '""') + '"';
}

export function csv(rows, categories) {
  const names = new Map(categories.map(({ id, name }) => [id, name]));
  const lines = [["날짜", "구분", "금액", "통화", "분류", "가맹점·내용", "결제 수단", "메모"]];
  for (const row of rows) {
    lines.push([row.date, row.kind === "expense" ? "지출" : "수입", decimal(row.amountMinor, row.currency),
      row.currency, names.get(row.category), row.title, row.method, row.note]);
  }
  return Buffer.from("\uFEFF" + lines.map((line) => line.map(csvCell).join(",")).join("\r\n") + "\r\n", "utf8");
}
