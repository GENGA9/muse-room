import { join } from "node:path";
import { COMMAND_TIMEOUT_MS, locateCommand, runCommand } from "./command.js";
import { createUsageHistory } from "./history.js";
import { parseStatus } from "./parse.js";

export const READ_INTERVAL_MS = 10 * 60_000;
export const MANUAL_GAP_MS = 30_000;
const SHARED_HISTORY_MS = 15 * 24 * 3_600_000;

const MESSAGES = {
  failed: "usage: the status command did not finish successfully",
  unreadable: "usage: the status output could not be read",
  storage: "usage: the history could not be saved",
};

export function createUsageService(directory, {
  locate = () => locateCommand(process.env),
  clock = Date.now,
  timeoutMs = COMMAND_TIMEOUT_MS,
  history = createUsageHistory(join(directory, "history.json")),
  report = (message) => console.error(message),
} = {}) {
  const abort = new AbortController();
  const reported = new Set();
  let command = locate();
  let used = null;
  let resetsAt = null;
  let resetsLabel = null;
  let readAt = null;
  let attemptedAt = null;
  let problem = null;
  let running = null;
  let timer;

  function note(kind, happened) {
    if (!happened) return void reported.delete(kind);
    if (!reported.has(kind)) report(MESSAGES[kind]);
    reported.add(kind);
  }

  function accept(output) {
    const now = clock();
    ({ used, resetsAt, resetsLabel } = parseStatus(output, now));
    readAt = now;
    problem = used === null || (resetsAt === null && resetsLabel === null) ? "unreadable" : null;
    note("failed", false);
    note("unreadable", problem !== null);
    if (used === null) return;
    try {
      history.record({ at: now, used, resetsAt });
      note("storage", false);
    } catch {
      note("storage", true);
    }
  }

  function refresh({ manual = false } = {}) {
    command ??= locate();
    if (!command || abort.signal.aborted) return Promise.resolve();
    if (running) return running;
    if (manual && attemptedAt !== null && clock() - attemptedAt < MANUAL_GAP_MS) return Promise.resolve();
    attemptedAt = clock();
    running = runCommand(command, { timeoutMs, signal: abort.signal })
      .then(accept, () => {
        if (abort.signal.aborted) return;
        problem = "failed";
        note("failed", true);
      })
      .finally(() => (running = null));
    return running;
  }

  function recentSamples(now) {
    try {
      return history.read().filter(({ at }) => at > now - SHARED_HISTORY_MS);
    } catch {
      note("storage", true);
      return [];
    }
  }

  function state() {
    const now = clock();
    const expired = resetsAt !== null && now >= resetsAt && readAt < resetsAt;
    return {
      supported: command !== null,
      used: expired ? null : used,
      resetsAt,
      resetsLabel,
      readAt,
      problem: expired ? "expired" : problem,
      reading: running !== null,
      refreshableAt: attemptedAt === null ? now : attemptedAt + MANUAL_GAP_MS,
      now,
      samples: command ? recentSamples(now) : [],
    };
  }

  function start() {
    void refresh();
    timer = setInterval(() => void refresh(), READ_INTERVAL_MS);
    timer.unref();
  }

  function stop() {
    clearInterval(timer);
    abort.abort();
  }

  return { start, stop, refresh, state };
}
