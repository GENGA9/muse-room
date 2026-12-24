import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { AppError } from "../home-apps.js";
import { acknowledge, claim, createHistory, failure, progress, sample, success } from "./history.js";
import { extract } from "./content.js";
import { createWebReader, systemClock, TIME_LIMIT, webUrl } from "./network.js";
import { config, find, MAX_ITEMS, save, source } from "./settings.js";

const MINUTE = 60_000;
const JOB_LIFE = 5 * MINUTE;
const MAX_JOBS = 128;
const MAX_RUNNING = 4;

function asProblem(error) {
  if (error instanceof AppError) return { status: error.status, message: error.message, details: error.details };
  return { status: 500, message: "확인 기록을 처리하지 못했습니다.", details: {} };
}

function publicItem(item) {
  const { seed: _seed, generation: _generation, ...settings } = item;
  return settings;
}

export function createWatchService(context, {
  clock = systemClock, reader = createWebReader({ clock }), history = createHistory(join(context.directory, "runtime.json")),
  reportError = (error) => console.error("watch:", error.code ?? error.message),
} = {}) {
  const jobs = new Map();
  const tasks = new Set();
  const running = new Set();
  const itemSearches = new Map();
  let timer;
  let stopped = false;

  function pruneJobs() {
    const now = clock.now();
    for (const [id, job] of jobs) if (job.expires <= now) jobs.delete(id);
    for (const [id, until] of itemSearches) if (until <= now) itemSearches.delete(id);
  }

  function read() {
    const { revision, data } = context.read();
    const runtime = history.read();
    return { revision, items: data.items, runtime };
  }

  function state() {
    const { revision, items, runtime } = read();
    let unseen = 0;
    let pending = 0;
    const records = items.map((item) => {
      const row = progress(item, runtime.items[item.id]);
      for (const event of row.events) {
        if (event.seq > runtime.seen) unseen++;
        if (!event.notified) pending++;
      }
      return {
        ...publicItem(item), current: row.value.display, previous: row.previous, lastChange: row.lastChange,
        lastCheck: row.lastCheck, error: row.error, retryAt: row.retryAt, checking: running.has(item.id),
        changes: row.events.length,
      };
    });
    return { revision, version: runtime.version, through: runtime.sequence, unseen, pending, items: records };
  }

  function changes(id) {
    const { items, runtime } = read();
    return progress(find({ items }, id), runtime.items[id]).events.map(({ notified: _notified, ...event }) => event);
  }

  function seen(through) {
    const runtime = history.read();
    const next = acknowledge(runtime, through);
    if (runtime !== next) history.save(next);
  }

  function notify() {
    const { items, runtime } = read();
    const { next, notices } = claim(runtime, items);
    if (runtime !== next) history.save(next);
    return notices;
  }

  function launch(id, work) {
    running.add(id);
    const task = work().catch(reportError).finally(() => {
      running.delete(id);
      tasks.delete(task);
    });
    tasks.add(task);
  }

  function canStart(item) {
    return tasks.size < MAX_RUNNING && reader.available(webUrl(item.url));
  }

  function itemReady(item, row, now) {
    return Math.max(row.lastCheck + MINUTE, row.retryAt, itemSearches.get(item.id) ?? 0) <= now;
  }

  function jobFor() {
    pruneJobs();
    if (stopped) throw new AppError(503, "지켜보기 서버가 종료 중입니다.");
    if (jobs.size >= MAX_JOBS) throw new AppError(429, "미리 확인 요청이 많습니다. 잠시 뒤 다시 시도해 주세요.");
    const job = { id: randomUUID(), status: "pending", expires: clock.now() + JOB_LIFE };
    jobs.set(job.id, job);
    return job;
  }

  async function inspect(item) {
    const until = clock.now() + TIME_LIMIT;
    const result = extract(item, await reader.read(item.url));
    if (clock.now() > until) throw new AppError(504, "15초 안에 페이지를 읽지 못했습니다.");
    return result;
  }

  function launchCheck(item, job) {
    itemSearches.set(item.id, clock.now() + MINUTE);
    launch(item.id, async () => {
      let result;
      let error;
      try {
        result = await inspect(item);
      } catch (problem) {
        error = asProblem(problem);
      }
      if (stopped) return;
      try {
        const { items, runtime } = read();
        const latest = items.find(({ id }) => id === item.id);
        if (!latest || latest.generation !== item.generation) throw new AppError(409, "확인 중 항목 설정이 변경되었습니다.");
        const previous = progress(latest, runtime.items[item.id]);
        const at = clock.now();
        const update = error
          ? { sequence: runtime.sequence, state: failure(latest, previous, error, at) }
          : success(latest, previous, result.value, at, runtime.sequence);
        history.save({ ...runtime, sequence: update.sequence, items: { ...runtime.items, [item.id]: update.state } });
      } catch (problem) {
        if (!job) throw problem;
        error = asProblem(problem);
      }
      if (job) Object.assign(job, error ? { status: "failed", error } : { status: "ready", preview: summarize(result) });
    });
  }

  function preview(draft, id) {
    const fields = config(draft);
    const { items, runtime } = read();
    const item = id === undefined ? null : find({ items }, id);
    if (!item && items.length >= MAX_ITEMS) throw new AppError(409, "항목은 최대 50개까지 등록할 수 있습니다.");
    if (item && (running.has(item.id) || !itemReady(item, progress(item, runtime.items[item.id]), clock.now())) &&
        source(fields) === source(item)) {
      throw new AppError(429, "같은 항목은 1분 간격으로 확인할 수 있습니다. 실패 후에는 더 오래 기다립니다.");
    }
    if (!canStart(fields)) throw new AppError(429, "사이트나 서버가 확인 중입니다. 잠시 뒤 다시 시도해 주세요.");
    if (item && (running.has(item.id) || (itemSearches.get(item.id) ?? 0) > clock.now())) {
      throw new AppError(429, "같은 항목은 1분에 한 번 확인할 수 있습니다.");
    }
    const job = jobFor();
    if (item) itemSearches.set(item.id, clock.now() + MINUTE);
    launch(item?.id ?? job.id, async () => {
      try {
        const result = await inspect(fields);
        if (!stopped) Object.assign(job, { status: "ready", preview: summarize(result),
          proof: { fields, id, sample: sample(result.value, clock.now()) } });
      } catch (error) {
        if (!stopped) Object.assign(job, { status: "failed", error: asProblem(error) });
      }
    });
    return { job: job.id };
  }

  function manual(id) {
    const { items, runtime } = read();
    const item = find({ items }, id);
    if (item.paused) throw new AppError(409, "쉬는 중인 항목입니다. 확인을 다시 시작해 주세요.");
    const row = progress(item, runtime.items[id]);
    if (row.retryAt > clock.now()) {
      throw new AppError(429, "실패 또는 사이트 요청 제한으로 쉬는 중입니다.", { retryAt: row.retryAt });
    }
    if (running.has(id) || !itemReady(item, row, clock.now())) {
      throw new AppError(429, "같은 항목은 1분에 한 번 확인할 수 있습니다.");
    }
    if (!canStart(item)) throw new AppError(429, "사이트나 서버가 확인 중입니다. 잠시 뒤 다시 시도해 주세요.");
    const job = jobFor();
    launchCheck(item, job);
    return { job: job.id };
  }

  function jobStatus(id) {
    const job = jobs.get(id);
    if (!job || job.expires <= clock.now()) throw new AppError(404, "확인 결과가 만료되었습니다. 다시 확인해 주세요.");
    if (job.error) throw new AppError(job.error.status, job.error.message, job.error.details);
    return { status: job.status, preview: job.preview };
  }

  function settings({ revision, job: id, item: itemId, draft }) {
    const fields = config(draft);
    const snapshot = context.update(revision, (data) => {
      const previous = itemId === undefined ? null : find(data, itemId);
      if (previous && source(previous) === source(fields)) return save(data, fields, previous);
      if (id) jobStatus(id);
      const proof = jobs.get(id)?.proof;
      if (!proof || proof.id !== itemId || source(proof.fields) !== source(fields)) {
        throw new AppError(400, "현재 주소와 읽는 방식으로 먼저 미리 확인해 주세요.");
      }
      return save(data, fields, previous, proof.sample);
    });
    jobs.delete(id);
    return { revision: snapshot.revision };
  }

  function tick() {
    if (stopped) return;
    pruneJobs();
    const { items, runtime } = read();
    const active = new Set(items.map(({ id }) => id));
    const saved = Object.entries(runtime.items);
    if (saved.some(([id]) => !active.has(id))) {
      history.save({ ...runtime, items: Object.fromEntries(saved.filter(([id]) => active.has(id))) });
    }
    const now = clock.now();
    for (const item of items) {
      if (tasks.size >= MAX_RUNNING) break;
      if (item.paused || running.has(item.id)) continue;
      const row = progress(item, runtime.items[item.id]);
      if (now >= row.lastCheck + item.interval * MINUTE && itemReady(item, row, now) && canStart(item)) launchCheck(item);
    }
  }

  function schedule() {
    timer = clock.setTimeout(() => {
      try {
        tick();
      } catch (error) {
        reportError(error);
      } finally {
        if (!stopped) schedule();
      }
    }, 2000);
  }

  return {
    state, changes, preview, manual, jobStatus, settings, seen, notify,
    start: schedule,
    async stop() {
      stopped = true;
      clock.clearTimeout(timer);
      reader.stop();
      await Promise.all(tasks);
      jobs.clear();
    },
  };
}

function summarize({ value, excerpt, method, suggestion }) {
  return { value: value.display, excerpt, method, suggestion };
}
