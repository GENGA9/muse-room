import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { renameWaitingForReaders } from "./space-files.mjs";

const OWNER_FILE = "owner.json";
const JOURNAL_FILE = "swapping.json";
const LONGEST_RUN_MS = 30 * 60_000;

export const isPresent = (path) => lstatSync(path, { throwIfNoEntry: false }) !== undefined;
const remove = (path) => rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
const copyWhole = (from, to) => cpSync(from, to, { recursive: true, verbatimSymlinks: true });

function readJsonIfWhole(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function movedByRename(from, to, rename) {
  try {
    renameWaitingForReaders(from, to, rename);
    return true;
  } catch (error) {
    if (error.code !== "EXDEV") throw error;
    return false;
  }
}

function moveIntoStaging(from, to, rename) {
  mkdirSync(dirname(to), { recursive: true });
  if (movedByRename(from, to, rename)) return;
  copyWhole(from, `${to}.partial`);
  renameSync(`${to}.partial`, to);
  remove(from);
}

function moveOutOfStaging(from, to, rename) {
  mkdirSync(dirname(to), { recursive: true });
  if (movedByRename(from, to, rename)) return;
  copyWhole(from, to);
  renameSync(from, `${from}.gone`);
  remove(`${from}.gone`);
}

export class StagingFolder {
  constructor({ root, base, names = [], rename = renameSync, recovery = "같은 명령을 다시 실행하면 먼저 되돌립니다." }) {
    this.root = root;
    this.next = join(root, "next");
    this.previous = join(root, "previous");
    this.journal = join(root, JOURNAL_FILE);
    this.base = base;
    this.names = names;
    this.rename = rename;
    this.recovery = recovery;
  }

  replace(build, checkSwapped = () => {}) {
    mkdirSync(this.root);
    let result;
    try {
      writeFileSync(join(this.root, OWNER_FILE), JSON.stringify({ pid: process.pid, startedAt: Date.now() }));
      mkdirSync(this.next);
      mkdirSync(this.previous);
      result = build(this.next);
      this.swapIn(checkSwapped);
    } catch (error) {
      if (!existsSync(this.journal)) this.clearQuietly();
      throw error;
    }
    return { result, leftover: this.clearQuietly() ? null : this.root };
  }

  clear() {
    remove(this.next);
    remove(this.previous);
    remove(this.root);
  }

  clearQuietly() {
    try {
      this.clear();
      return true;
    } catch {
      return false;
    }
  }

  swapIn(checkSwapped) {
    const absent = this.names.filter((name) => !isPresent(join(this.base, name)));
    writeFileSync(this.journal, JSON.stringify({ absent, names: this.names }), { flush: true });
    try {
      for (const name of this.names) {
        const target = join(this.base, name);
        const kept = join(this.previous, name);
        const made = join(this.next, name);
        if (!absent.includes(name)) moveIntoStaging(target, kept, this.rename);
        if (isPresent(made)) moveOutOfStaging(made, target, this.rename);
        checkSwapped(name, { target, kept });
      }
      rmSync(this.journal);
    } catch (error) {
      this.restoreAfter(error);
      throw error;
    }
    this.removeEmptyParents(this.names);
  }

  restoreAfter(failure) {
    try {
      this.restorePrevious();
    } catch (error) {
      throw new Error(`바꿔 넣다가 실패했고(${failure.message}) 이전 파일도 다 되돌리지 못했습니다(${error.message}). ${this.root}를 지우지 말고 ${this.recovery}`, { cause: failure });
    }
  }

  restorePrevious() {
    const { absent = [], names = this.names } = readJsonIfWhole(this.journal) ?? {};
    for (const name of names) {
      const target = join(this.base, name);
      const kept = join(this.previous, name);
      if (isPresent(kept)) {
        remove(target);
        moveOutOfStaging(kept, target, this.rename);
      } else if (absent.includes(name)) remove(target);
    }
    rmSync(this.journal);
    this.removeEmptyParents(absent);
  }

  removeEmptyParents(names) {
    for (const name of names) {
      for (let parent = dirname(name); parent !== "."; parent = dirname(parent)) {
        const folder = join(this.base, parent);
        if (!isPresent(folder)) continue;
        if (readdirSync(folder).length) break;
        rmdirSync(folder);
      }
    }
  }

  clearInterruptedRun() {
    if (!isPresent(this.root)) return false;
    const ownerFile = join(this.root, OWNER_FILE);
    if (!existsSync(ownerFile) && readdirSync(this.root).length) throw new Error(`이 스크립트가 만들지 않은 폴더가 있어 멈춥니다. 내용을 확인하고 옮겨 주세요: ${this.root}`);
    if (this.isInUse(readJsonIfWhole(ownerFile))) throw new Error(`이 폴더를 쓰는 다른 명령이 아직 실행 중입니다. 끝난 뒤 다시 실행하세요: ${this.root}`);
    if (existsSync(this.journal)) this.restorePrevious();
    this.clear();
    return true;
  }

  isInUse(owner) {
    if (!Number.isInteger(owner?.pid) || owner.pid === process.pid || Date.now() - owner.startedAt > LONGEST_RUN_MS) return false;
    try {
      process.kill(owner.pid, 0);
      return true;
    } catch (error) {
      return error.code === "EPERM";
    }
  }
}
