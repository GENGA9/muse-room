#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { MAID_ID, MANIFEST, REQUIRED_SCENES } from "./register-maid.mjs";
import { findCodeCards, keepCodeCards } from "./roleplay-card-files.mjs";
import { GENERATED_NAMES } from "./stage-videos.mjs";

export const EXIT = { clean: 0, failed: 1, atRisk: 3, wrongRelease: 4, damaged: 5 };
export const RECORD = "record.json";

export const INSTALLED_FOLDERS = ["client/src", "server/src", "drizzle"];
const REPLACED_FOLDERS = ["client/src/viewer/", "client/src/art/", "server/src/roleplay/"];
const GENERATED = GENERATED_NAMES.map((name) => `client/src/${name}`);
export const SETTINGS = "server/src/config.json";
const SETTINGS_OF_THIS_INSTALL = /^(?:install\.|spaceSlug$)/;
export const TEMPLATE_FILES = new Set(["client/src/main.tsx", "client/src/api.ts", "client/src/spaceTarget.ts", "client/src/theme.css"]);
const STAGE_SOURCES = ["space/scripts", "space/stills", "space/client/src/viewer/home/emotion-placement.json", "web/home-clips", "web/home-voice"];
const RELEASES_TO_COMPARE = 30;
const REVISION = /^[0-9a-f]{16}$/;
const PICTURE = /^([a-z]+)\.(?:png|jpeg|jpg|webp)$/;

export class WrongRelease extends Error {}

export const defaultRepo = fileURLToPath(new URL("../../", import.meta.url));
const toPosix = (path) => path.split(sep).join("/");
export const sha256 = (content) => createHash("sha256").update(content).digest("hex");
const blobId = (content) => createHash("sha1").update(`blob ${content.length}\0`).update(content).digest("hex");
export const contentOf = (file) => (lstatSync(file).isSymbolicLink() ? Buffer.from(`link:${readlinkSync(file)}`) : readFileSync(file));

export function filesUnder(root, folder = root) {
  if (!lstatSync(folder, { throwIfNoEntry: false })?.isDirectory()) return [];
  return readdirSync(folder, { withFileTypes: true })
    .flatMap((entry) => (entry.isDirectory() ? filesUnder(root, join(folder, entry.name)) : [toPosix(relative(root, join(folder, entry.name)))]))
    .sort();
}

function git(repo, args, options = {}) {
  return execFileSync("git", ["-C", repo, "-c", "core.autocrlf=false", ...args], { maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"], ...options });
}

export function fullCommit(repo, name) {
  try {
    return git(repo, ["rev-parse", "--verify", "--quiet", `${name}^{commit}`], { encoding: "utf8" }).trim();
  } catch {
    throw new Error(`받아 둔 저장소에 이 커밋이 없습니다: ${name}. git -C "${repo}" fetch origin ${name} 을 한 번 실행한 뒤 다시 하고, 그래도 없으면 멈춰서 알리세요.`);
  }
}

export function releaseFiles(repo, commit) {
  const listed = git(repo, ["ls-tree", "-r", "-z", "--full-tree", commit, "--", ...INSTALLED_FOLDERS.map((folder) => `space/${folder}`)], { encoding: "utf8" });
  return new Map(
    listed.split("\0").filter(Boolean).map((line) => {
      const [facts, path] = line.split("\t");
      return [path.slice("space/".length), facts.split(" ")[2]];
    }),
  );
}

const isGenerated = (path) => GENERATED.some((name) => path === name || path.startsWith(`${name}/`));
export const isReplacedByUpdate = (path) => REPLACED_FOLDERS.some((folder) => path.startsWith(folder));
const isCompared = (path) => !path.startsWith("drizzle/") && path !== SETTINGS && !isGenerated(path);

function differenceCount(release, installed) {
  const changed = [...release].filter(([path, id]) => isCompared(path) && installed.get(path)?.blob !== id).length;
  const added = [...installed.keys()].filter((path) => isReplacedByUpdate(path) && !release.has(path)).length;
  return changed + added;
}

function chooseRelease(repo, installed, named) {
  const wanted = named ? fullCommit(repo, named) : null;
  const recent = git(repo, ["log", "--format=%H", "-n", String(RELEASES_TO_COMPARE), "HEAD", ...(wanted ? [wanted] : []), "--", "space"], { encoding: "utf8" });
  const commits = [...new Set([...(wanted ? [wanted] : []), ...recent.split("\n").filter(Boolean)])];
  const compared = commits
    .map((commit) => ({ commit, files: releaseFiles(repo, commit) }))
    .filter(({ files }) => files.size > 0)
    .map(({ commit, files }) => ({ commit, files, differences: differenceCount(files, installed) }));
  if (compared.length === 0) throw new Error(`스페이스판이 든 커밋을 찾지 못했습니다: ${repo}`);
  const closest = compared.reduce((best, release) => (release.differences < best.differences ? release : best));
  const chosen = wanted ? compared.find(({ commit }) => commit === wanted) : closest;
  if (!chosen) throw new Error(`이 커밋에는 스페이스판이 없습니다: ${wanted}`);
  if (chosen.differences > closest.differences) {
    throw new WrongRelease(
      `설치된 판으로 적은 ${chosen.commit}과는 파일 ${chosen.differences}개가 다르고, ${closest.commit}과는 ${closest.differences}개만 다릅니다. 설치된 판을 잘못 적은 것 같으니 적어 둔 기록을 다시 확인하고, 맞으면 --installed 값을 ${closest.commit}(으)로 바꿔 다시 실행하세요.`,
    );
  }
  return chosen;
}

function installedStage(installed) {
  const has = (folder) => [...installed.keys()].some((path) => path.startsWith(`client/src/media/${folder}/`));
  if (has("v2")) return 4;
  if (has("prone-v2")) return 3;
  const seated = [...installed.keys()].filter((path) => path.startsWith("client/src/media/seated-v3/"));
  if (seated.length === 0) return 0;
  return seated.length > 2 ? 2 : 1;
}

function regenerate(repo, commit, stage, work) {
  const present = STAGE_SOURCES.filter((path) => git(repo, ["ls-tree", "--full-tree", commit, "--", path], { encoding: "utf8" }).trim());
  const archive = join(work, "release.tar");
  git(repo, ["archive", "--format=tar", "-o", archive, commit, "--", ...present]);
  execFileSync("tar", ["-xf", basename(archive)], { cwd: work, stdio: ["ignore", "ignore", "pipe"] });
  rmSync(archive);
  const made = join(work, "made");
  mkdirSync(join(made, "client", "src"), { recursive: true });
  execFileSync(process.execPath, [join(work, "space", "scripts", "stage-videos.mjs"), "--space", made, "--stage", String(stage)], { stdio: ["ignore", "ignore", "pipe"] });
  return new Map(filesUnder(made).filter(isGenerated).map((path) => [path, blobId(readFileSync(join(made, path)))]));
}

function releasedServer(repo, commit, work) {
  const folder = join(work, "released");
  mkdirSync(folder);
  git(repo, ["archive", "--format=tar", "-o", join(folder, "server.tar"), commit, "--", "space/server/src"]);
  execFileSync("tar", ["-xf", "server.tar"], { cwd: folder, stdio: ["ignore", "ignore", "pipe"] });
  return join(folder, "space");
}

function readCodeCards({ space, repo, commit, work, atRisk, outside }) {
  const changed = [...atRisk, ...outside].map(({ path }) => path).filter((path) => path.startsWith("server/src/"));
  return changed.length ? findCodeCards({ space, changed, released: releasedServer(repo, commit, work) }) : { cards: [], unread: [] };
}

const briefCard = ({ world, path, change }) => ({ id: world.definition.id, name: world.definition.name, author: world.definition.author ?? "", from: path, change });

function flattened(value, prefix = "") {
  if (typeof value !== "object" || value === null) return [[prefix, value]];
  return Object.entries(value).flatMap(([key, inner]) => flattened(inner, prefix ? `${prefix}.${key}` : key));
}

function changedSettings(repo, commit, space) {
  const file = join(space, SETTINGS);
  if (!existsSync(file)) return [];
  const read = (text) => new Map(flattened(JSON.parse(text.replace(/^\uFEFF/, ""))));
  const released = read(git(repo, ["show", `${commit}:space/${SETTINGS}`], { encoding: "utf8" }));
  const current = read(readFileSync(file, "utf8"));
  return [...new Set([...released.keys(), ...current.keys()])]
    .filter((key) => !SETTINGS_OF_THIS_INSTALL.test(key) && released.get(key) !== current.get(key))
    .map((key) => ({ key, released: released.get(key) ?? null, current: current.get(key) ?? null }));
}

function readManifest(home) {
  try {
    const manifest = JSON.parse(readFileSync(join(home, MANIFEST), "utf8").replace(/^\uFEFF/, ""));
    return typeof manifest === "object" && manifest !== null ? manifest : null;
  } catch {
    return null;
  }
}

function maidProblem(folder, home, manifest, files) {
  if (lstatSync(home).isSymbolicLink()) return "실제 폴더가 아니라 링크입니다";
  if (!MAID_ID.test(folder)) return "폴더 이름이 id 규칙(영어 소문자·숫자·붙임표 1~32자)에 맞지 않습니다";
  if (!files.includes(MANIFEST)) return "maid.json이 없습니다";
  if (!manifest) return "maid.json을 읽을 수 없습니다";
  if (manifest.id !== folder) return "maid.json의 id가 폴더 이름과 다릅니다";
  if (!REVISION.test(manifest.revision)) return "maid.json의 revision이 16자리 16진수가 아닙니다";
  const scenes = files.flatMap((path) => (dirname(path) === manifest.revision ? (PICTURE.exec(basename(path))?.[1] ?? []) : []));
  const missing = REQUIRED_SCENES.filter((scene) => !scenes.includes(scene));
  return missing.length ? `필수 그림이 빠졌습니다: ${missing.join(", ")}` : null;
}

function readMaids(space) {
  const root = join(space, "shared", "maids");
  if (!existsSync(root)) return { sets: [], files: {} };
  const files = Object.fromEntries(filesUnder(root).map((path) => [path, sha256(contentOf(join(root, path)))]));
  const sets = readdirSync(root, { withFileTypes: true })
    .filter((entry) => !entry.isFile())
    .map(({ name: folder }) => {
      const home = join(root, folder);
      const own = filesUnder(home);
      const manifest = readManifest(home);
      return {
        id: folder,
        name: typeof manifest?.name === "string" ? manifest.name : null,
        revision: typeof manifest?.revision === "string" ? manifest.revision : null,
        fileCount: own.length,
        problem: maidProblem(folder, home, manifest, own),
      };
    });
  return { sets, files };
}

function readInstalled(space) {
  const paths = INSTALLED_FOLDERS.flatMap((folder) => filesUnder(join(space, folder)).map((path) => `${folder}/${path}`));
  return new Map(
    paths.map((path) => {
      const content = contentOf(join(space, path));
      return [path, { blob: blobId(content), sha256: sha256(content) }];
    }),
  );
}

function classify(installed, released, generated) {
  const expected = new Map([...[...released].filter(([path]) => !isGenerated(path)), ...generated]);
  const report = { atRisk: [], outside: [], template: [], missing: [] };
  for (const [path, { blob, sha256: hash }] of installed) {
    if (path === SETTINGS || expected.get(path) === blob || (isGenerated(path) && released.get(path) === blob)) continue;
    const entry = { path, change: expected.has(path) ? "modified" : "added", sha256: hash };
    const overwritten = expected.has(path) ? !path.startsWith("drizzle/") : isReplacedByUpdate(path) || isGenerated(path);
    if (overwritten) report.atRisk.push(entry);
    else if (TEMPLATE_FILES.has(path)) report.template.push(path);
    else report.outside.push(entry);
  }
  report.missing = [...expected.keys()].filter((path) => !installed.has(path));
  return report;
}

const isInside = (parent, child) => {
  const path = relative(parent, child);
  return path === "" || (path !== ".." && !path.startsWith(`..${sep}`) && resolve(parent, path) === child);
};

function realLocation(path) {
  const full = resolve(path);
  return existsSync(full) ? realpathSync(full) : join(realLocation(dirname(full)), basename(full));
}

export function copyChecked(from, to, hash) {
  mkdirSync(dirname(to), { recursive: true });
  cpSync(from, to, { verbatimSymlinks: true, errorOnExist: true, force: false });
  if (sha256(contentOf(to)) !== hash) throw new Error(`보관한 파일이 원본과 다릅니다: ${to}`);
}

export function assertKeepFolder(space, keep) {
  if (isInside(realpathSync(space), realLocation(keep))) throw new Error(`보관 폴더는 스페이스 밖에 있어야 합니다: ${keep}`);
  if (existsSync(keep) && readdirSync(keep).length) throw new Error(`보관 폴더가 비어 있지 않습니다. 새 폴더를 쓰세요: ${keep}`);
}

function keepCopies({ space, keep, repo, record, released, work, found }) {
  mkdirSync(keep, { recursive: true });
  for (const { path, change, sha256: hash } of record.atRisk) {
    copyChecked(join(space, path), join(keep, "changed", path), hash);
    if (change !== "modified") continue;
    const original = isGenerated(path) ? readFileSync(join(work, "made", path)) : git(repo, ["cat-file", "blob", released.get(path)]);
    mkdirSync(dirname(join(keep, "original", path)), { recursive: true });
    writeFileSync(join(keep, "original", path), original);
  }
  for (const [path, hash] of Object.entries(record.maids.files)) copyChecked(join(space, "shared", "maids", path), join(keep, "maids", path), hash);
  const cards = keepCodeCards({
    space,
    keep,
    cards: found,
    isReleasedPicture: (file) => released.get(toPosix(relative(space, file))) === blobId(readFileSync(file)),
  });
  const cardFiles = Object.fromEntries(filesUnder(join(keep, "cards")).map((path) => [`cards/${path}`, sha256(readFileSync(join(keep, "cards", path)))]));
  const kept = { ...record, cards: { ...record.cards, found: cards, files: cardFiles } };
  writeFileSync(join(keep, RECORD), JSON.stringify(kept, null, 2), { flag: "wx" });
  return kept;
}

const hashIfPresent = (file) => (lstatSync(file, { throwIfNoEntry: false }) ? sha256(contentOf(file)) : null);

function compareWithRecord(space, recordFile, maids, atRisk) {
  const before = JSON.parse(readFileSync(recordFile, "utf8"));
  const kept = dirname(resolve(recordFile));
  const recorded = Object.entries(before.maids.files);
  const known = new Set(before.atRisk.map(({ path, sha256: hash }) => `${hash} ${path}`));
  return {
    recordedAt: before.checkedAt,
    lostMaidFiles: recorded.filter(([path]) => maids.files[path] === undefined).map(([path]) => path),
    changedMaidFiles: recorded.filter(([path, hash]) => maids.files[path] !== undefined && maids.files[path] !== hash).map(([path]) => path),
    newMaidFiles: Object.keys(maids.files).filter((path) => before.maids.files[path] === undefined),
    damagedCopies: [
      ...before.atRisk.filter(({ path, sha256: hash }) => hashIfPresent(join(kept, "changed", path)) !== hash).map(({ path }) => `changed/${path}`),
      ...recorded.filter(([path, hash]) => hashIfPresent(join(kept, "maids", path)) !== hash).map(([path]) => `maids/${path}`),
      ...Object.entries(before.cards?.files ?? {}).filter(([path, hash]) => hashIfPresent(join(kept, path)) !== hash).map(([path]) => path),
    ],
    customFilesNotInPlace: before.atRisk.filter(({ path, sha256: hash }) => hashIfPresent(join(space, path)) !== hash).map(({ path }) => path),
    unrecordedAtRisk: atRisk.filter(({ path, sha256: hash }) => !known.has(`${hash} ${path}`)).map(({ path }) => path),
  };
}

function exitCodeOf(atRisk, comparison) {
  if (!comparison) return atRisk.length ? EXIT.atRisk : EXIT.clean;
  if ([comparison.lostMaidFiles, comparison.changedMaidFiles, comparison.damagedCopies].some((found) => found.length)) return EXIT.damaged;
  return comparison.unrecordedAtRisk.length ? EXIT.atRisk : EXIT.clean;
}

export function inspectSpace({ space, repo = defaultRepo, installed: named, stage, keep, against, now = new Date() }) {
  const spaceRoot = resolve(space);
  if (!existsSync(join(spaceRoot, "client", "src"))) throw new Error(`스페이스의 client/src 폴더가 없습니다: ${spaceRoot}`);
  const keepRoot = keep && resolve(keep);
  if (keepRoot) assertKeepFolder(spaceRoot, keepRoot);
  const installed = readInstalled(spaceRoot);
  const { commit, files: released } = chooseRelease(resolve(repo), installed, named);
  const usedStage = stage ?? installedStage(installed);
  const work = mkdtempSync(join(tmpdir(), "muse-room-inspect-"));
  try {
    const generated = regenerate(resolve(repo), commit, usedStage, work);
    const maids = readMaids(spaceRoot);
    const classified = classify(installed, released, generated);
    const { cards: found, unread } = readCodeCards({ space: spaceRoot, repo: resolve(repo), commit, work, ...classified });
    const seen = {
      version: 1,
      checkedAt: now.toISOString(),
      installed: commit,
      stage: Number(usedStage),
      ...classified,
      settings: changedSettings(resolve(repo), commit, spaceRoot),
      maids,
      cards: { found: found.map(briefCard), unread },
    };
    const record = keepRoot ? keepCopies({ space: spaceRoot, keep: keepRoot, repo: resolve(repo), record: seen, released, work, found }) : seen;
    const comparison = against ? compareWithRecord(spaceRoot, against, maids, record.atRisk) : null;
    return { record, comparison, exitCode: exitCodeOf(record.atRisk, comparison) };
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

function main() {
  const text = { type: "string" };
  const { values: options } = parseArgs({ options: { space: text, repo: text, installed: text, stage: text, keep: text, against: text } });
  if (!options.space) throw new Error("--space <스페이스 폴더>를 지정하세요.");
  if (options.stage !== undefined && !/^[0-4]$/.test(options.stage)) throw new Error("--stage는 0~4 가운데 하나여야 합니다.");
  const { record, comparison, exitCode } = inspectSpace(options);
  const { maids, atRisk, outside, cards, ...facts } = record;
  const short = ({ path, change }) => `${change} ${path}`;
  console.log(JSON.stringify({ ...facts, atRisk: atRisk.map(short), outside: outside.map(short), maids: maids.sets, cards: { found: cards.found, unread: cards.unread }, comparison, kept: options.keep ? resolve(options.keep) : null }, null, 2));
  if (exitCode === EXIT.atRisk) console.error("업데이트나 되돌리기로 사라질 수 있는 파일이 있습니다(atRisk). 덮어쓰지 말고 멈춘 뒤 사용자에게 알리세요.");
  if (cards.found.length) console.error(`코드에 직접 넣은 시나리오 카드 ${cards.found.length}장을 찾았습니다(cards.found): ${cards.found.map(({ name }) => name).join(", ")}`);
  if (cards.unread.length) console.error("카드가 들어 있을 수 있지만 꺼내지 못한 코드가 있습니다(cards.unread). 카드가 없다고 보고하지 마세요.");
  if (exitCode === EXIT.damaged) console.error("등록된 메이드나 보관한 파일이 앞선 기록과 다릅니다(comparison). 아무것도 지우지 말고 사용자에게 알리세요.");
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
