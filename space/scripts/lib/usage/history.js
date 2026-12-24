import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const HOUR = 3_600_000;
export const KEEP_MS = 35 * 24 * HOUR;
export const REPEAT_MS = HOUR;
const MAX_BYTES = 2 * 1024 * 1024;
const VERSION = 1;

function isSample(sample) {
  return Number.isFinite(sample?.at) && Number.isFinite(sample.used) && sample.used >= 0 &&
    (sample.resetsAt === null || Number.isFinite(sample.resetsAt));
}

function load(file) {
  try {
    if (statSync(file).size > MAX_BYTES) throw new SyntaxError("too large");
    const stored = JSON.parse(readFileSync(file, "utf8"));
    if (stored?.version !== VERSION || !Array.isArray(stored.samples)) throw new SyntaxError("unknown shape");
    return stored.samples
      .filter(isSample)
      .map(({ at, used, resetsAt }) => ({ at, used, resetsAt }))
      .sort((left, right) => left.at - right.at);
  } catch (error) {
    if (error.code === "ENOENT") return [];
    if (!(error instanceof SyntaxError)) throw error;
    renameSync(file, `${file}.broken`);
    return [];
  }
}

function store(file, samples) {
  mkdirSync(dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, JSON.stringify({ version: VERSION, samples }), { flag: "wx" });
    renameSync(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
}

export function createUsageHistory(file) {
  let samples;
  const read = () => (samples ??= load(file));

  function record({ at, used, resetsAt }) {
    const current = read();
    const last = current.at(-1);
    const changed = !last || last.used !== used || last.resetsAt !== resetsAt || at - last.at >= REPEAT_MS || at < last.at;
    if (!changed) return;
    const next = current.filter((sample) => sample.at > at - KEEP_MS && sample.at <= at);
    next.push({ at, used, resetsAt });
    store(file, next);
    samples = next;
  }

  return { read, record };
}
