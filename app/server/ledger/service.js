import { randomUUID } from "node:crypto";
import { AppError } from "../home-apps.js";
import { createStore, digest } from "./store.js";
import {
  BASE_CATEGORIES, DEFAULT_CATEGORY, amountMinor, categoryId, check, csv, currencyCode,
  daysUntil, shiftDate, subscription, text, todayIn, transaction, validDate,
} from "./values.js";

const PAGE = 40;
const BATCH = 100;
const SETTINGS = "settings";
const DEFAULT_SETTINGS = { categories: BASE_CATEGORIES, subscriptions: [], subscriptionCategory: "subscription" };
const dateGroup = (date) => date ? "month-" + date.slice(0, 7) : "undated";
const monthGroup = (month) => "month-" + month;
const isMonth = (value) => typeof value === "string" && /^\d{4}-\d{2}$/.test(value) && validDate(value + "-01");
const isRowGroup = (group) => group === "undated" || group.startsWith("month-");
const isConfirmed = (record) => record.state === "confirmed";
const normalized = (value) => value.normalize("NFKC").trim().toLocaleLowerCase("ko");
const rowOrder = (a, b) => (b.date ?? "").localeCompare(a.date ?? "") || b.id.localeCompare(a.id);

function settings(groups) {
  return groups.get(SETTINGS)?.[0] ?? DEFAULT_SETTINGS;
}

function editGroups(snapshot) {
  const changes = new Map();
  const get = (key) => changes.get(key) ?? snapshot.groups.get(key) ?? [];
  const put = (key, rows) => changes.set(key, rows);
  const append = (key, row) => {
    if (!changes.has(key)) put(key, [...get(key)]);
    changes.get(key).push(row);
  };
  function replace(group, previous, next = null) {
    put(group, get(group).filter(({ id }) => id !== previous.id));
    if (next) append(dateGroup(next.date), next);
  }
  return { changes, get, put, append, replace };
}

function page(rows, query) {
  const requested = Number(query.get("offset"));
  const offset = Number.isSafeInteger(requested) && requested >= 0 ? requested : 0;
  const start = Math.min(offset, Math.max(0, Math.floor((rows.length - 1) / PAGE) * PAGE));
  return { rows: rows.slice(start, start + PAGE), total: rows.length, offset: start, pageSize: PAGE };
}

function summaries(rows) {
  const totals = new Map();
  const categories = new Map();
  for (const row of rows) {
    const key = row.currency + "/" + row.kind;
    const categoryKey = key + "/" + row.category;
    const value = BigInt(row.amountMinor);
    totals.set(key, (totals.get(key) ?? 0n) + value);
    categories.set(categoryKey, (categories.get(categoryKey) ?? 0n) + value);
  }
  const records = (map) => [...map].sort(([a], [b]) => a.localeCompare(b)).map(([key, minor]) => {
    const [currency, kind, category] = key.split("/");
    return { currency, kind, category, minor: String(minor) };
  });
  return { totals: records(totals), breakdown: records(categories) };
}

function allDrafts(groups) {
  const drafts = [];
  for (const [group, rows] of groups) {
    if (!isRowGroup(group)) continue;
    for (const row of rows) if (row.state === "draft") drafts.push(row);
  }
  return drafts;
}

function possibleDuplicate(row, groups) {
  return Boolean(row.date && row.amountMinor && row.title && groups.get(dateGroup(row.date))?.some((current) =>
    isConfirmed(current) && current.date === row.date && current.currency === row.currency &&
    current.amountMinor === row.amountMinor && normalized(current.title) === normalized(row.title)));
}

function upcoming(rows, today) {
  return rows.filter((row) => {
    if (!row.date || row.ending) return false;
    const days = daysUntil(row.date, today);
    return days >= 0 && days <= row.remindDays;
  });
}

const cycleDenominator = Array.from({ length: 120 }, (_, index) => BigInt(index + 1)).reduce((a, b) => a * b, 1n);

function monthlyEquivalent(rows) {
  const results = new Map();
  for (const row of rows) {
    if (row.ending || !row.date) continue;
    const amount = BigInt(row.amountMinor) * (cycleDenominator / BigInt(row.months));
    results.set(row.currency, (results.get(row.currency) ?? 0n) + amount);
  }
  return [...results].sort(([a], [b]) => a.localeCompare(b)).map(([currency, amount]) => ({
    currency, minor: String((amount + cycleDenominator / 2n) / cycleDenominator),
  }));
}

export function createLedger(directory, { clock = () => new Date(), zone = "Asia/Seoul" } = {}) {
  const store = createStore(directory, { clock });
  const today = () => todayIn(clock, zone);

  function month(query) {
    const { manifest, groups } = store.load();
    const date = today();
    const key = query.get("month") ?? date.slice(0, 7);
    check(isMonth(key), "조회할 달을 확인해 주세요.");
    const { categories } = settings(groups);
    const rows = groups.get(monthGroup(key)) ?? [];
    const confirmed = rows.filter(isConfirmed);
    const previousKey = shiftDate(key + "-01", -1)?.slice(0, 7);
    const prior = previousKey ? (groups.get(monthGroup(previousKey)) ?? []).filter(isConfirmed) : [];
    const search = normalized((query.get("q") ?? "").slice(0, 160));
    const category = query.get("category");
    const filtered = confirmed.filter((row) => (!category || row.category === category) &&
      (!search || [row.title, row.method, row.note].some((value) => normalized(value).includes(search))));
    return {
      revision: manifest.revision, today: date, month: key, categories, ...summaries(confirmed),
      previous: summaries(prior).totals, budgets: rows.filter((row) => row.state === "budget")
        .map((row) => ({ currency: row.currency, minor: String(row.amountMinor) })),
      count: confirmed.length, ...page(filtered.sort(rowOrder), query),
    };
  }

  function drafts(query) {
    const { manifest, groups } = store.load();
    const result = page(allDrafts(groups).sort(rowOrder), query);
    return {
      ...result, revision: manifest.revision, today: today(), categories: settings(groups).categories,
      rows: result.rows.map((row) => ({ ...row, duplicate: possibleDuplicate(row, groups) })),
    };
  }

  function subscriptions() {
    const { manifest, groups } = store.load();
    const date = today();
    const rows = [...settings(groups).subscriptions].sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999"));
    return { revision: manifest.revision, today: date, rows, monthly: monthlyEquivalent(rows),
      upcoming: upcoming(rows, date).map(({ id }) => id) };
  }

  function badge() {
    const { manifest, groups } = store.load();
    const date = today();
    const drafts = allDrafts(groups);
    const due = upcoming(settings(groups).subscriptions, date);
    return { revision: manifest.revision, today: date, drafts: drafts.length, upcoming: due.length,
      pending: drafts.some((row) => !row.notified) || due.some((row) => row.notifiedFor !== row.date) };
  }

  function tick() {
    const snapshot = store.load();
    const current = settings(snapshot.groups);
    const date = today();
    const edit = editGroups(snapshot);
    const rows = current.subscriptions.map((row) => {
      let due = row.date;
      if (row.ending || !due || due >= date) return row;
      while (due && due < date) {
        const group = dateGroup(due);
        edit.append(group, {
          id: randomUUID(), state: "draft", source: "subscription", date: due,
          currency: row.currency, amountMinor: row.amountMinor, kind: "expense",
          category: current.subscriptionCategory ?? DEFAULT_CATEGORY,
          title: row.name, method: "", note: "", notified: false,
        });
        due = shiftDate(due, row.months, row.anchor);
      }
      return { ...row, date: due, notifiedFor: null };
    });
    if (edit.changes.size) edit.put(SETTINGS, [{ ...current, subscriptions: rows }]);
    return store.update(snapshot, edit.changes);
  }

  function claim() {
    const snapshot = store.load();
    const current = settings(snapshot.groups);
    const due = new Set(upcoming(current.subscriptions, today()).filter((row) => row.notifiedFor !== row.date)
      .map(({ id }) => id));
    const edit = editGroups(snapshot);
    let drafts = 0;
    for (const [group, rows] of snapshot.groups) {
      if (!isRowGroup(group) || !rows.some((row) => row.state === "draft" && !row.notified)) continue;
      edit.put(group, rows.map((row) => {
        if (row.state !== "draft" || row.notified) return row;
        drafts++;
        return { ...row, notified: true };
      }));
    }
    if (due.size) edit.put(SETTINGS, [{ ...current, subscriptions: current.subscriptions.map((row) =>
      due.has(row.id) ? { ...row, notifiedFor: row.date } : row) }]);
    store.update(snapshot, edit.changes, false);
    return { drafts, upcoming: due.size };
  }

  function muse(input) {
    check(Object.keys(input).every((key) => key === "items"), "뮤즈 경로에서는 초안만 추가할 수 있습니다.");
    check(Array.isArray(input.items) && input.items.length > 0 && input.items.length <= BATCH, "초안은 한 번에 1~100건을 넣을 수 있습니다.");
    const snapshot = store.load();
    const { categories } = settings(snapshot.groups);
    const edit = editGroups(snapshot);
    let added = 0;
    for (const item of input.items) {
      check(item && typeof item === "object" && !Array.isArray(item) &&
        Object.keys(item).every((key) => ["key", "date", "amount", "currency", "kind", "category", "title", "method", "note"].includes(key)),
      "뮤즈 초안 필드를 확인해 주세요.");
      const hash = digest(text(item.key ?? "", 200, true));
      const keys = "keys-" + hash.slice(0, 2);
      if (edit.get(keys).includes(hash)) continue;
      const row = transaction(item, null, categories, true);
      edit.append(keys, hash);
      edit.append(dateGroup(row.date), { ...row, id: randomUUID(), state: "draft", source: "muse", notified: false });
      added++;
    }
    return { revision: store.update(snapshot, edit.changes), added, skipped: input.items.length - added };
  }

  function user(input) {
    if ((input.op === "subscription-save" && input.id !== undefined) || input.op === "subscription-delete") tick();
    const snapshot = store.load();
    const revision = snapshot.manifest.revision;
    check(Number.isSafeInteger(input.revision) && input.revision >= 0, "revision이 필요합니다.");
    if (input.revision !== revision) throw new AppError(409, "가계부가 변경되었습니다. 최신 내용을 확인해 주세요.", { revision });
    const date = today();
    const current = settings(snapshot.groups);
    const { categories } = current;
    const edit = editGroups(snapshot);

    function find(ref, state) {
      check(ref && typeof ref.id === "string" && (ref.month === "undated" || isMonth(ref.month)), "거래를 다시 선택해 주세요.");
      const group = ref.month === "undated" ? ref.month : monthGroup(ref.month);
      const row = edit.get(group).find((row) => row.id === ref.id && row.state === state);
      if (!row) throw new AppError(404, "해당 거래를 찾을 수 없습니다.");
      return [group, row];
    }

    function saveSettings(change) {
      edit.put(SETTINGS, [{ ...current, ...change }]);
    }

    switch (input.op) {
      case "add": {
        const row = transaction(input.item, date, categories);
        edit.append(dateGroup(row.date), { ...row, id: randomUUID(), state: "confirmed" });
        break;
      }
      case "edit":
      case "delete": {
        const [group, row] = find(input.ref, "confirmed");
        edit.replace(group, row, input.op === "edit" ? { ...row, ...transaction(input.item, date, categories) } : null);
        break;
      }
      case "draft-edit": {
        const [group, row] = find(input.ref, "draft");
        edit.replace(group, row, { ...row, ...transaction(input.item, null, categories, true) });
        break;
      }
      case "draft-edit-many":
      case "draft-confirm":
      case "draft-discard": {
        check(Array.isArray(input.refs) && input.refs.length > 0 && input.refs.length <= BATCH, "검토할 초안을 선택해 주세요.");
        const items = input.refs.map((ref) => find(ref, "draft"));
        check(new Set(items.map(([, row]) => row.id)).size === items.length, "같은 초안을 한 번만 선택해 주세요.");
        const fields = {};
        if (input.op === "draft-edit-many") {
          if (input.category) fields.category = categoryId(input.category, categories);
          if (input.kind) {
            check(input.kind === "expense" || input.kind === "income", "지출 또는 수입을 선택해 주세요.");
            fields.kind = input.kind;
          }
          if (input.date) {
            check(validDate(input.date), "거래 날짜를 확인해 주세요.");
            fields.date = input.date;
          }
          if (input.method) fields.method = text(input.method, 80, true);
          check(Object.keys(fields).length > 0, "함께 수정할 값을 입력해 주세요.");
        }
        for (const [group, row] of items) {
          if (input.op === "draft-confirm") {
            check(row.date && row.currency && row.kind && row.amountMinor && row.title, "먼저 초안의 빈 필수 항목을 채워 주세요.");
            const { notified, ...fields } = row;
            edit.replace(group, row, { ...fields, state: "confirmed" });
          } else if (input.op === "draft-edit-many") {
            edit.replace(group, row, { ...row, ...fields });
          } else {
            edit.replace(group, row);
          }
        }
        break;
      }
      case "category-add":
      case "category-rename": {
        const name = text(input.name ?? "", 36, true);
        const add = input.op === "category-add";
        const id = add ? randomUUID() : categoryId(input.id, categories);
        check(add ? categories.length < 100 : typeof input.id === "string" && input.id !== "", "분류 목록을 확인해 주세요.");
        check(!categories.some((item) => item.id !== id && normalized(item.name) === normalized(name)), "이미 같은 이름의 분류가 있습니다.");
        saveSettings({ categories: add ? [...categories, { id, name }] : categories.map((item) => item.id === id ? { id, name } : item) });
        break;
      }
      case "category-merge": {
        check(typeof input.from === "string" && input.from && typeof input.into === "string" && input.into, "두 분류를 선택해 주세요.");
        const from = categoryId(input.from, categories);
        const into = categoryId(input.into, categories);
        check(from !== into && from !== DEFAULT_CATEGORY, "미분류를 유지하고 서로 다른 두 분류를 선택해 주세요.");
        for (const [group, rows] of snapshot.groups) {
          if (isRowGroup(group) && rows.some((row) => row.category === from)) {
            edit.put(group, rows.map((row) => row.category === from ? { ...row, category: into } : row));
          }
        }
        saveSettings({ categories: categories.filter(({ id }) => id !== from),
          subscriptionCategory: current.subscriptionCategory === from ? into : current.subscriptionCategory });
        break;
      }
      case "budget": {
        check(isMonth(input.month), "예산을 정할 달을 확인해 주세요.");
        const currency = currencyCode(input.currency);
        const group = monthGroup(input.month);
        const rows = edit.get(group).filter((row) => row.state !== "budget" || row.currency !== currency);
        if (input.amount !== "") rows.push({ state: "budget", currency, amountMinor: amountMinor(input.amount, currency) });
        edit.put(group, rows);
        break;
      }
      case "subscription-save":
      case "subscription-delete": {
        const rows = current.subscriptions;
        const editing = input.id !== undefined;
        const existing = rows.find(({ id }) => id === input.id);
        check(editing ? existing : input.op === "subscription-save" && rows.length < 200, "구독 목록을 확인해 주세요.");
        const rest = rows.filter(({ id }) => id !== input.id);
        if (input.op === "subscription-save") rest.push({ ...subscription(input, existing), id: existing?.id ?? randomUUID() });
        saveSettings({ subscriptions: rest });
        break;
      }
      default: throw new AppError(400, "알 수 없는 가계부 작업입니다.");
    }
    return { revision: store.update(snapshot, edit.changes) };
  }

  function exportMonth(query) {
    const key = query.get("month") ?? today().slice(0, 7);
    check(isMonth(key), "내보낼 달을 확인해 주세요.");
    const { groups } = store.load();
    const rows = (groups.get(monthGroup(key)) ?? []).filter(isConfirmed).sort(rowOrder);
    return { filename: `ledger-${key}.csv`, bytes: csv(rows, settings(groups).categories) };
  }

  return { month, drafts, subscriptions, badge, claim, muse, tick, user, exportMonth };
}
