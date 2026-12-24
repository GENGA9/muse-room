import { createHash, randomUUID } from "node:crypto";
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AppError } from "../home-apps.js";

const LIMIT = 1024 * 1024;
const GROUP = /^(?:settings|undated|month-\d{4}-\d{2}|keys-[0-9a-f]{2})$/;
const FILE = /^[0-9a-f-]{36}\.json$/;
const HASH = /^[0-9a-f]{64}$/;
const decoder = new TextDecoder("utf-8", { fatal: true });

export function digest(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function readJson(bytes) {
  if (bytes.length > LIMIT) throw new Error();
  return JSON.parse(decoder.decode(bytes));
}

function signature(file) {
  const stat = statSync(file, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile() || stat.size > LIMIT) throw new Error();
  return [stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(":");
}

function syncDirectory(directory) {
  if (process.platform === "win32") return;
  const fd = openSync(directory, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function remove(file) {
  try {
    rmSync(file, { force: true });
  } catch {}
}

function stage(file, text, staged) {
  const fd = openSync(file, "wx");
  staged.push(file);
  try {
    writeFileSync(fd, text);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function* pack(rows) {
  let parts = [];
  let size = 2;
  for (const row of rows) {
    const json = JSON.stringify(row);
    const bytes = Buffer.byteLength(json);
    if (bytes + 2 > LIMIT) throw new AppError(413, "가계부 저장 용량을 초과했습니다.");
    if (size + bytes + Number(parts.length > 0) > LIMIT) {
      yield "[" + parts.join(",") + "]";
      parts = [];
      size = 2;
    }
    size += bytes + Number(parts.length > 0);
    parts.push(json);
  }
  if (parts.length) yield "[" + parts.join(",") + "]";
}

export function createStore(directory, { clock = () => new Date() } = {}) {
  const indexPath = join(directory, "manifest.json");
  const empty = { format: 1, revision: 0, updatedAt: null, groups: {}, retired: [] };
  let state;

  function load() {
    try {
      const stamp = signature(indexPath);
      if (stamp === null) {
        if (state?.stamp) throw new Error();
        return state ??= { stamp, manifest: empty, groups: new Map(), signatures: new Map() };
      }
      if (stamp === state?.stamp && [...state.signatures].every(([file, saved]) => signature(join(directory, file)) === saved)) {
        return state;
      }
      const manifest = readJson(readFileSync(indexPath));
      if (manifest.format !== 1 || !Number.isSafeInteger(manifest.revision) || manifest.revision < 0 ||
          !Number.isFinite(Date.parse(manifest.updatedAt)) || !manifest.groups || Array.isArray(manifest.groups) ||
          typeof manifest.groups !== "object" || !Array.isArray(manifest.retired) ||
          !manifest.retired.every((file) => typeof file === "string" && FILE.test(file))) throw new Error();
      const groups = new Map();
      const signatures = new Map();
      const retired = new Set(manifest.retired);
      for (const [group, entries] of Object.entries(manifest.groups)) {
        if (!GROUP.test(group) || !Array.isArray(entries) || !entries.length) throw new Error();
        const rows = [];
        for (const entry of entries) {
          if (typeof entry?.file !== "string" || !FILE.test(entry.file) || !HASH.test(entry.hash ?? "") ||
              signatures.has(entry.file) || retired.has(entry.file)) throw new Error();
          const path = join(directory, entry.file);
          const saved = signature(path);
          const bytes = readFileSync(path);
          if (!saved || digest(bytes) !== entry.hash) throw new Error();
          const chunk = readJson(bytes);
          if (!Array.isArray(chunk)) throw new Error();
          for (const row of chunk) rows.push(row);
          signatures.set(entry.file, saved);
        }
        groups.set(group, rows);
      }
      return state = { stamp, manifest, groups, signatures };
    } catch {
      throw new AppError(500, "가계부 저장 파일을 읽을 수 없습니다. 원본을 보존했습니다.");
    }
  }

  function update(snapshot, changes, advance = true) {
    if (!changes.size) return snapshot.manifest.revision;
    const { manifest: previous, groups, signatures } = snapshot;
    const manifest = {
      format: 1, revision: previous.revision + Number(advance), updatedAt: clock().toISOString(),
      groups: { ...previous.groups }, retired: [],
    };
    const nextGroups = new Map(groups);
    const nextSignatures = new Map(signatures);
    const staged = [];
    const temp = join(directory, randomUUID() + ".tmp");
    let published = false;
    try {
      mkdirSync(directory, { recursive: true });
      for (const [group, rows] of changes) {
        if (!GROUP.test(group)) throw new Error();
        for (const { file } of previous.groups[group] ?? []) {
          manifest.retired.push(file);
          nextSignatures.delete(file);
        }
        if (!rows.length) {
          delete manifest.groups[group];
          nextGroups.delete(group);
          continue;
        }
        const refs = [];
        for (const bytes of pack(rows)) {
          const file = randomUUID() + ".json";
          const path = join(directory, file);
          stage(path, bytes, staged);
          refs.push({ file, hash: digest(bytes) });
          nextSignatures.set(file, signature(path));
        }
        manifest.groups[group] = refs;
        nextGroups.set(group, rows);
      }
      const json = JSON.stringify(manifest);
      if (Buffer.byteLength(json) > LIMIT) throw new AppError(413, "가계부 저장 용량을 초과했습니다.");
      stage(temp, json, staged);
      syncDirectory(directory);
      renameSync(temp, indexPath);
      published = true;
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(500, "가계부를 저장하지 못했습니다. 다시 시도해 주세요.");
    } finally {
      if (!published) for (const path of staged) remove(path);
    }
    state = undefined;
    try {
      syncDirectory(directory);
      state = { stamp: signature(indexPath), manifest, groups: nextGroups, signatures: nextSignatures };
      for (const file of previous.retired) remove(join(directory, file));
    } catch {}
    return manifest.revision;
  }

  return { load, update };
}
