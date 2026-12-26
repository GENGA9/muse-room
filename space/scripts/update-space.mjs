#!/usr/bin/env node
import { lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  assertKeepFolder,
  contentOf,
  copyChecked,
  defaultRepo,
  EXIT,
  filesUnder,
  fullCommit,
  INSTALLED_FOLDERS,
  inspectSpace,
  isReplacedByUpdate,
  releaseFiles,
  SETTINGS,
  sha256,
  TEMPLATE_FILES,
  WrongRelease,
} from "./inspect-space.mjs";
import { isPresent, StagingFolder } from "./staging-folder.mjs";
import { generatedFilesStaging, STAGING_FOLDER, UPDATE_FOLDER } from "./stage-videos.mjs";

export const BACKUP_RECORD = "backup.json";
const CODE_FOLDERS = ["client/src", "server/src"];
const SCENE_TABLE = "client/src/scene-media.ts";
const defaultRelease = fileURLToPath(new URL("../", import.meta.url));

const readJson = (file) => JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
const isCode = (path) => CODE_FOLDERS.some((folder) => path.startsWith(`${folder}/`));
const isInstalled = (path) => INSTALLED_FOLDERS.some((folder) => path.startsWith(`${folder}/`));

function assertPlainPath(path) {
  if (typeof path !== "string" || path.includes("\\") || path.split("/").some((part) => ["", ".", ".."].includes(part))) {
    throw new Error(`목록에 쓸 수 없는 경로가 있습니다: ${path}`);
  }
}

function assertRealFolders(space, path) {
  for (let parent = dirname(path); parent !== "."; parent = dirname(parent)) {
    const facts = lstatSync(join(space, parent), { throwIfNoEntry: false });
    if (facts && !facts.isDirectory()) throw new Error(`실제 폴더가 아니라 링크나 파일이라 바꾸지 않습니다: ${join(space, parent)}`);
  }
}

const hashesUnder = (root, folders) =>
  new Map(folders.flatMap((folder) => filesUnder(join(root, folder)).map((path) => [`${folder}/${path}`, sha256(contentOf(join(root, folder, path)))])));

function readSlug(space) {
  const { slug } = readJson(join(space, "space.json"));
  if (typeof slug !== "string" || !slug) throw new Error("space.json에 slug가 없습니다.");
  return slug;
}

function assertNotInterrupted(space) {
  const left = [UPDATE_FOLDER, STAGING_FOLDER].find((name) => isPresent(join(space, name)));
  if (left) throw new Error(`중간에 끊긴 실행의 흔적(${left})이 있어 멈춥니다. 지우지 말고 --recover로 먼저 되돌린 뒤 미리 보기부터 다시 하세요.`);
}

function verifiedRelease(root) {
  const { files } = readJson(join(root, "release.json"));
  if (!Array.isArray(files) || files.length === 0) throw new Error(`release.json에 파일 목록이 없습니다: ${root}`);
  for (const { path, sha256: hash } of files) {
    assertPlainPath(path);
    const file = join(root, path);
    if (!lstatSync(file, { throwIfNoEntry: false })?.isFile() || sha256(readFileSync(file)) !== hash) throw new Error(`받은 파일이 release.json과 다릅니다: ${path}`);
    if (TEMPLATE_FILES.has(path)) throw new Error(`새 판에 스페이스 틀 파일이 들어 있어 멈춥니다: ${path}`);
  }
  return new Map(files.filter(({ path }) => isInstalled(path)).map(({ path, sha256: hash }) => [path, hash]));
}

function planSettings(space, slug) {
  const settings = readJson(join(space, SETTINGS));
  const facts = { scriptsDir: settings.install?.scriptsDir ?? null, voiceHome: settings.install?.voiceHome ?? null };
  if (settings.spaceSlug !== undefined) return { content: null, report: { ...facts, spaceSlug: settings.spaceSlug === slug ? "이미 있음" : `space.json의 slug와 다름: ${settings.spaceSlug}` } };
  return { content: Buffer.from(`${JSON.stringify({ ...settings, spaceSlug: slug }, null, 2)}\n`), report: { ...facts, spaceSlug: "추가" } };
}

function planMigrations(current, released, installedRelease) {
  const plan = { added: [], alreadyThere: [], missing: [] };
  for (const [path, hash] of released) {
    if (isCode(path)) continue;
    if (current.get(path) === hash) plan.alreadyThere.push(path);
    else if (current.has(path)) throw new Error(`같은 이름의 마이그레이션이 새 판과 내용이 다릅니다. 바꾸지 말고 알리세요: ${path}`);
    else if (installedRelease.has(path)) plan.missing.push(path);
    else plan.added.push(path);
  }
  return plan;
}

function checkRecord({ space, repo, recordFile }) {
  const before = readJson(recordFile);
  const { record, comparison } = inspectSpace({ space, repo, installed: before.installed, stage: before.stage, against: recordFile });
  const lost = [...comparison.lostMaidFiles, ...comparison.changedMaidFiles, ...comparison.damagedCopies];
  if (lost.length) return { record, stop: { exitCode: EXIT.damaged, reason: "등록된 메이드나 보관한 파일이 기록과 다릅니다. 아무것도 바꾸지 않았습니다.", files: lost } };
  const { unrecordedAtRisk } = comparison;
  if (unrecordedAtRisk.length) return { record, stop: { exitCode: EXIT.atRisk, reason: "기록에 없는, 직접 고친 파일이 있습니다. 보존 검사를 새 폴더로 다시 하세요. 아무것도 바꾸지 않았습니다.", files: unrecordedAtRisk } };
  return { record, stop: null };
}

function consentStop(record, overwriteListed) {
  if (record.atRisk.length === 0 || overwriteListed) return null;
  return {
    exitCode: EXIT.atRisk,
    reason: "직접 고친 파일이 사라집니다. 목록을 사용자에게 보여 주고 덮어써도 된다는 답을 받은 뒤에만 --overwrite-listed를 붙이세요. 아무것도 바꾸지 않았습니다.",
    files: record.atRisk.map(({ path }) => path),
  };
}

function toChanges(current, wanted, removable) {
  const changes = [];
  for (const [path, { hash, source }] of wanted) {
    if (current.get(path) !== hash) changes.push({ path, before: current.get(path) ?? null, after: hash, source });
  }
  for (const [path, hash] of current) {
    if (!wanted.has(path) && removable(path)) changes.push({ path, before: hash, after: null, source: null });
  }
  return changes.sort((left, right) => (left.path < right.path ? -1 : 1));
}

function planUpdate({ space, repo, release, record }) {
  const current = hashesUnder(space, INSTALLED_FOLDERS);
  const released = verifiedRelease(release);
  const commit = fullCommit(repo, "HEAD");
  const slug = readSlug(space);
  const settings = planSettings(space, slug);
  const migrations = planMigrations(current, released, releaseFiles(repo, record.installed));
  const fromRelease = [...released].filter(([path]) => (isCode(path) ? path !== SETTINGS && path !== SCENE_TABLE : migrations.added.includes(path)));
  const wanted = new Map(fromRelease.map(([path, hash]) => [path, { hash, source: join(release, path) }]));
  if (settings.content) wanted.set(SETTINGS, { hash: sha256(settings.content), source: settings.content });
  const isShipped = (path) => fromRelease.some(([shipped]) => shipped.startsWith(`${path.split("/").slice(0, 3).join("/")}/`));
  const changes = toChanges(current, wanted, (path) => isReplacedByUpdate(path) && isShipped(path));
  return { changes, current, commit, slug, report: { from: record.installed, to: commit, migrations, settings: settings.report } };
}

function readBackup(folder) {
  if (!isPresent(join(folder, BACKUP_RECORD))) throw new Error(`백업 폴더에 ${BACKUP_RECORD}이 없습니다. update-space.mjs가 만든 백업만 되돌립니다: ${folder}`);
  const backup = readJson(join(folder, BACKUP_RECORD));
  const kept = hashesUnder(folder, CODE_FOLDERS);
  const listed = Object.entries(backup.files);
  const broken = listed.filter(([path, hash]) => kept.get(path) !== hash).map(([path]) => path);
  if (broken.length || kept.size !== listed.length) throw new Error(`백업이 만들 때와 다릅니다. 되돌리지 말고 알리세요: ${broken.join(", ") || "목록에 없는 파일이 있음"}`);
  for (const [path] of listed) assertPlainPath(path);
  return { ...backup, files: new Map(listed) };
}

function planRestore({ space, restore, record }) {
  const backup = readBackup(restore);
  const slug = readSlug(space);
  if (backup.slug !== slug) throw new Error(`다른 스페이스의 백업입니다: ${backup.slug}`);
  if (backup.release !== record.installed) throw new Error(`이 백업은 ${backup.release} 판으로 올릴 때 만든 것인데 지금 설치된 판은 ${record.installed}입니다. 백업 폴더를 다시 확인하세요.`);
  const current = hashesUnder(space, CODE_FOLDERS);
  const leftAlone = new Set([...TEMPLATE_FILES, SETTINGS, ...record.outside.map(({ path }) => path)].filter((path) => current.has(path)));
  const wanted = new Map([...backup.files].filter(([path]) => !leftAlone.has(path)).map(([path, hash]) => [path, { hash, source: join(restore, path) }]));
  const changes = toChanges(current, wanted, (path) => !leftAlone.has(path));
  const migrationsLeft = filesUnder(join(space, "drizzle")).map((path) => `drizzle/${path}`).filter((path) => !backup.migrations.includes(path));
  const differentButLeft = [...leftAlone].filter((path) => current.get(path) !== backup.files.get(path));
  return { changes, current, report: { from: record.installed, to: backup.installed, stage: backup.stage, migrationsLeft, differentButLeft } };
}

function makeBackup({ space, folder, plan, record, now }) {
  mkdirSync(folder, { recursive: true });
  const files = Object.fromEntries([...plan.current].filter(([path]) => isCode(path)));
  for (const [path, hash] of Object.entries(files)) copyChecked(join(space, path), join(folder, path), hash);
  const facts = {
    version: 1,
    createdAt: now.toISOString(),
    slug: plan.slug,
    installed: record.installed,
    release: plan.commit,
    stage: record.stage,
    migrations: [...plan.current.keys()].filter((path) => path.startsWith("drizzle/")),
    files,
  };
  writeFileSync(join(folder, BACKUP_RECORD), JSON.stringify(facts, null, 2), { flag: "wx" });
  readBackup(folder);
}

function updateStaging(space, names = [], rename = renameSync) {
  return new StagingFolder({ root: join(space, UPDATE_FOLDER), base: space, names, rename, recovery: "--recover로 되돌리세요." });
}

function swapFiles(space, changes, rename) {
  const byPath = new Map(changes.map((change) => [change.path, change]));
  const hashAt = (file) => (isPresent(file) ? sha256(contentOf(file)) : null);
  const prepare = (next) => {
    for (const { path, after, source } of changes) {
      if (after === null) continue;
      if (typeof source === "string") {
        copyChecked(source, join(next, path), after);
        continue;
      }
      mkdirSync(dirname(join(next, path)), { recursive: true });
      writeFileSync(join(next, path), source);
    }
  };
  const check = (path, { target, kept }) => {
    const { before, after } = byPath.get(path);
    if (hashAt(kept) !== before) throw new Error(`확인한 뒤에 파일이 바뀌어 멈추고 되돌렸습니다: ${path}`);
    if (hashAt(target) !== after) throw new Error(`바꿔 넣은 파일이 새 파일과 달라 되돌렸습니다: ${path}`);
  };
  return updateStaging(space, [...byPath.keys()], rename).replace(prepare, check).leftover;
}

export function updateSpace({ space, repo = defaultRepo, release = defaultRelease, record: recordFile, backup, restore, apply = false, overwriteListed = false, rename = renameSync, now = new Date() }) {
  if (!recordFile) throw new Error("--record <보존 검사의 record.json>을 지정하세요.");
  const spaceRoot = realpathSync(resolve(space));
  const backupRoot = backup && resolve(backup);
  if (Boolean(backupRoot) === Boolean(restore)) throw new Error("--backup <새 백업 폴더>(업데이트)와 --restore <백업 폴더>(되돌리기) 가운데 하나만 지정하세요.");
  assertNotInterrupted(spaceRoot);
  if (backupRoot) assertKeepFolder(spaceRoot, backupRoot);

  const { record, stop } = checkRecord({ space: spaceRoot, repo: resolve(repo), recordFile: resolve(recordFile) });
  if (stop) return { ...stop, applied: false };
  const plan = restore
    ? planRestore({ space: spaceRoot, restore: resolve(restore), record })
    : planUpdate({ space: spaceRoot, repo: resolve(repo), release: resolve(release), record });
  for (const { path } of plan.changes) assertRealFolders(spaceRoot, path);
  const paths = (matches) => plan.changes.filter(matches).map(({ path }) => path);
  const report = {
    action: restore ? "되돌리기" : "업데이트",
    ...plan.report,
    added: paths(({ before }) => before === null),
    changed: paths(({ before, after }) => before !== null && after !== null),
    removed: paths(({ after }) => after === null),
  };
  const needsConsent = consentStop(record, overwriteListed);
  if (needsConsent) return { ...report, ...needsConsent, applied: false };
  if (!apply) return { ...report, applied: false, exitCode: EXIT.clean };
  if (backupRoot) makeBackup({ space: spaceRoot, folder: backupRoot, plan, record, now });
  const leftover = swapFiles(spaceRoot, plan.changes, rename);
  return { ...report, applied: true, backup: backupRoot ?? resolve(restore), leftover, exitCode: EXIT.clean };
}

export function recoverSpace({ space }) {
  const spaceRoot = realpathSync(resolve(space));
  const recovered = [
    [UPDATE_FOLDER, updateStaging(spaceRoot)],
    [STAGING_FOLDER, generatedFilesStaging(spaceRoot)],
  ].filter(([, staging]) => staging.clearInterruptedRun());
  return { action: "끊긴 실행 되돌리기", recovered: recovered.map(([name]) => name), exitCode: EXIT.clean };
}

function main() {
  const text = { type: "string" };
  const flag = { type: "boolean", default: false };
  const { values: options } = parseArgs({ options: { space: text, repo: text, record: text, backup: text, restore: text, apply: flag, "overwrite-listed": flag, recover: flag } });
  if (!options.space) throw new Error("--space <스페이스 폴더>를 지정하세요.");
  if (options.recover && Object.keys(options).some((name) => !["space", "recover"].includes(name) && options[name])) throw new Error("--recover는 --space하고만 함께 씁니다.");
  const { exitCode, ...report } = options.recover ? recoverSpace(options) : updateSpace({ ...options, overwriteListed: options["overwrite-listed"] });
  console.log(JSON.stringify(report, null, 2));
  if (report.reason) console.error(report.reason);
  else if (report.applied === false) console.error("미리 보기입니다. 아무것도 바꾸지 않았습니다. 이대로 바꾸려면 --apply를 붙이세요.");
  if (report.leftover) console.error(`파일은 바꿨지만 임시 폴더를 다 지우지 못했습니다. --recover로 정리하세요: ${basename(report.leftover)}`);
  process.exitCode = exitCode;
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(error instanceof WrongRelease ? EXIT.wrongRelease : EXIT.failed);
  }
}
