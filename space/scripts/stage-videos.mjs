#!/usr/bin/env node
import { createHash } from "node:crypto";
import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { renameWaitingForReaders } from "./space-files.mjs";

export const MAX_BUNDLE_FILE_BYTES = 16_777_216;
export const MAX_TOTAL_MEDIA_BYTES = 2_000_000_000;
export const DEFAULT_STAGE = 3;
export const EMPTY_SCENE_MEDIA = `export interface SceneMediaEntry {
  id: string;
  folder: string;
  manifest: unknown;
  files: Record<string, string>;
  voices?: Record<string, string>;
}

export const sceneMedia: readonly SceneMediaEntry[] = [];
`;

export const SPOKEN_LINE_GROUPS = ["wake", "todo", "chat", "pat", "ribbon", "leanin", "flustered", "pout", "forgive"];
const SPOKEN_LINE_FILE = new RegExp(`^(?:${SPOKEN_LINE_GROUPS.join("|")})-\\d+\\.wav$`);

export const EMOTION_KINDS = ["laugh", "giggle", "surprise", "shy", "think", "content", "sigh", "hum"];
export const STAGING_FOLDER = ".muse-room-stage";
const OWNER_FILE = "owner.json";
const JOURNAL_FILE = "swapping.json";
const LONGEST_RUN_MS = 30 * 60_000;
export const PRERECORDED_VOICE_FOLDER = "prerecorded-voice";
export const MAX_PRERECORDED_VOICE_BYTES = 8 * 1024 * 1024;
export const GENERATED_NAMES = ["media", "scene-voice", "line-voice", "emotion-voice", "scene-media.ts", "line-voice.ts", "emotion-voice.ts"];

const PLACEMENT_PATH = "client/src/viewer/home/emotion-placement.json";

const SCENE_ORDER = ["close", "seated", "prone"];
const CLOSE = { id: "close", folder: "v2" };
const PRONE = { id: "prone", folder: "prone-v2" };
const SEATED = { id: "seated", folder: "seated-v3" };
const STAGES = {
  0: [],
  1: [{ ...SEATED, idleOnly: true }],
  2: [SEATED],
  3: [SEATED, PRONE],
  4: [SEATED, PRONE, CLOSE],
};

export function missingSceneNotice(skipped) {
  if (!skipped.includes(PRONE.folder)) return "";
  return `엎드린 자세 영상(${PRONE.folder})이 아직 없어 이번에는 넣지 않았습니다. 화면은 앉은 자세로 동작하고 설정의 '엎드린 자세'는 '준비 중'으로 남습니다. ${PRONE.folder} 폴더가 들어 있는 저장소를 받은 뒤 같은 명령을 다시 실행하세요.`;
}

const bundleRoot = fileURLToPath(new URL("../", import.meta.url));
const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const readJson = (file) => JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));

export function defaultSource(root = bundleRoot) {
  const own = join(root, "media", "home-clips");
  return existsSync(own) ? own : resolve(root, "../web/home-clips");
}

export function defaultVoiceSource(root = bundleRoot) {
  const own = join(root, "media", "home-voice", "v1");
  return existsSync(own) ? own : resolve(root, "../web/home-voice/v1");
}

export function spokenLineFiles(source) {
  const indexFile = join(source, "index.json");
  if (!existsSync(indexFile)) return [];
  return readJson(indexFile)
    .filter((name) => SPOKEN_LINE_FILE.test(name) && existsSync(join(source, name)))
    .sort();
}

export function emotionPlacementFile(space) {
  const candidates = [
    join(space, PLACEMENT_PATH),
    join(bundleRoot, PLACEMENT_PATH),
    resolve(bundleRoot, "../../avatar-viewer/src/home/emotion-placement.json"),
  ];
  return candidates.find((file) => existsSync(file)) ?? null;
}

export function placedEmotionKinds(placementFile) {
  if (!placementFile) return [];
  const clips = Object.values(readJson(placementFile)).flatMap((scene) => Object.values(scene));
  const used = new Set(clips.flat().map(({ sound }) => sound));
  return EMOTION_KINDS.filter((kind) => used.has(kind));
}

export function emotionSoundFiles(source, kinds = EMOTION_KINDS) {
  const indexFile = join(source, "index.json");
  const listed = existsSync(indexFile) ? readJson(indexFile) : null;
  const sounds = {};
  for (const kind of listed?.version === 1 ? kinds : []) {
    const pattern = new RegExp(`^${kind}-\\d+\\.wav$`);
    const names = (listed.sounds?.[kind] ?? []).filter((name) => pattern.test(name) && existsSync(join(source, name)));
    if (names.length) sounds[kind] = names;
  }
  return { sounds, names: Object.values(sounds).flat().sort() };
}

function collectVoice(path, contents) {
  if (statSync(path).size > MAX_PRERECORDED_VOICE_BYTES) {
    throw new Error(`음성 파일 한도 ${MAX_PRERECORDED_VOICE_BYTES}바이트를 넘었습니다: ${path}`);
  }
  const content = readFileSync(path);
  if (content.length === 0 || content.length > MAX_PRERECORDED_VOICE_BYTES) throw new Error(`음성 파일 크기가 올바르지 않습니다: ${path}`);
  const name = `${createHash("sha256").update(content).digest("hex")}.wav`;
  if (!contents.has(name)) contents.set(name, content);
  return name;
}

function writeVoiceTable({ source, target, names, tableName, exportName, contents }) {
  const entries = names.map((name) => [name, collectVoice(join(source, name), contents)]);
  const table = JSON.stringify(Object.fromEntries(entries), null, 2);
  writeFileSync(join(target, `${tableName}.ts`), `import type { LineVoiceFiles } from "./viewer-entry";\n\nexport const ${exportName}: LineVoiceFiles = ${table};\n`);
  return { count: names.length, bytes: entries.reduce((sum, [, name]) => sum + contents.get(name).length, 0) };
}

function ensureDirectory(path, inspect) {
  if (!inspect(path, { throwIfNoEntry: false })) mkdirSync(path, { recursive: true });
  if (!inspect(path).isDirectory()) throw new Error(`실제 폴더가 필요합니다: ${path}`);
}

function publishVoices(space, contents) {
  const bytes = [...contents.values()].reduce((sum, content) => sum + content.length, 0);
  const shared = join(space, "shared");
  const directory = join(shared, PRERECORDED_VOICE_FOLDER);
  if (!contents.size && !isPresent(directory)) return { count: 0, bytes, added: 0 };
  ensureDirectory(shared, statSync);
  ensureDirectory(directory, lstatSync);
  const temporary = join(directory, ".stage-voice.tmp");
  rmSync(temporary, { force: true });
  let added = 0;
  for (const [name, content] of contents) {
    const file = join(directory, name);
    const existing = lstatSync(file, { throwIfNoEntry: false });
    if (existing) {
      if (!existing.isFile() || existing.size !== content.length || !readFileSync(file).equals(content)) {
        throw new Error(`기존 음성 파일이 이름과 일치하지 않습니다: ${file}`);
      }
      continue;
    }
    try {
      writeFileSync(temporary, content, { flag: "wx", flush: true });
      renameWaitingForReaders(temporary, file, renameSync);
      added++;
    } finally {
      rmSync(temporary, { force: true });
    }
  }
  return { count: contents.size, bytes, added };
}

const isVoice = (name) => name.endsWith(".wav");

const SAMPLE_TABLE_PATH = ["moov", "trak", "mdia", "minf", "stbl", "stsd"];
const STSD_HEADER_BYTES = 8;

function childBoxes(content, start, end) {
  const boxes = [];
  let offset = start;
  while (offset + 8 <= end) {
    let size = content.readUInt32BE(offset);
    let header = 8;
    if (size === 1 && offset + 16 <= end) {
      size = Number(content.readBigUInt64BE(offset + 8));
      header = 16;
    } else if (size === 0) {
      size = end - offset;
    }
    if (size < header) break;
    boxes.push({ type: content.toString("latin1", offset + 4, offset + 8), start: offset + header, end: Math.min(offset + size, end) });
    offset += size;
  }
  return boxes;
}

export function videoSampleEntries(content) {
  let boxes = [{ start: 0, end: content.length }];
  for (const type of SAMPLE_TABLE_PATH) {
    boxes = boxes.flatMap((box) => childBoxes(content, box.start, box.end).filter((child) => child.type === type));
  }
  return boxes.flatMap((box) => childBoxes(content, box.start + STSD_HEADER_BYTES, box.end).map(({ type }) => type));
}

export function assertAppleCodecTag(content, name) {
  if (!videoSampleEntries(content).includes("avc3")) return;
  throw new Error(
    `코덱 태그가 avc3인 영상은 아이폰에서 재생되지 않을 수 있습니다: ${name} (avc1로 다시 포장하세요: tools/home-clips/repack-avc1/README.md, 또는 ffmpeg -i in.mp4 -map 0 -c copy -bsf:v "filter_units=remove_types=7|8" -tag:v avc1 -movflags +faststart out.mp4)`,
  );
}

function manifestFileNames(manifest) {
  const names = [manifest.poster];
  for (const clip of Object.values(manifest.clips ?? {})) {
    names.push(clip.file, ...(clip.variants ?? []), clip.enter, clip.exit);
    names.push(...(clip.lines ?? []).flatMap(({ cues }) => cues.map(({ voice }) => voice)));
  }
  return [...new Set(names.filter((name) => typeof name === "string" && name.length > 0))];
}

function onlyIdle(manifest) {
  const idle = manifest.clips?.idle;
  if (!idle) throw new Error("manifest에 idle 클립이 없습니다.");
  return { ...manifest, clips: { idle } };
}

function smallerStill(stillsRoot, index, folder, name, original) {
  const known = index[`${folder}/${name}`];
  if (!known) return null;
  const still = join(stillsRoot, folder, known.file);
  return existsSync(still) && sha256(original) === known.sha256 ? { name: known.file, path: still } : null;
}

function planScene(step, sourceRoot, stillsRoot, stillIndex) {
  const directory = join(sourceRoot, step.folder);
  const manifestPath = join(directory, "manifest.json");
  if (!existsSync(manifestPath)) return null;
  const complete = readJson(manifestPath);
  let manifest = step.idleOnly ? onlyIdle(complete) : complete;
  const files = [];
  const originalStills = [];
  for (const name of manifestFileNames(manifest)) {
    const original = join(directory, name);
    if (!existsSync(original)) throw new Error(`영상 파일이 없습니다: ${step.folder}/${name}`);
    let chosen = { name, path: original };
    if (name === manifest.poster && name.endsWith(".png")) {
      const still = smallerStill(stillsRoot, stillIndex, step.folder, name, original);
      if (still) {
        chosen = still;
        manifest = { ...manifest, poster: still.name };
      } else {
        originalStills.push(`${step.folder}/${name}`);
      }
    }
    const bytes = statSync(chosen.path).size;
    if (bytes > MAX_BUNDLE_FILE_BYTES) {
      throw new Error(`번들 파일 한도 ${MAX_BUNDLE_FILE_BYTES}바이트를 넘어 재생되지 않습니다: ${step.folder}/${chosen.name} (${bytes}바이트)`);
    }
    if (name.endsWith(".mp4")) assertAppleCodecTag(readFileSync(chosen.path), `${step.folder}/${name}`);
    files.push({ ...chosen, bytes });
  }
  return { id: step.id, folder: step.folder, manifest, files, originalStills };
}

function collectSceneVoices(scenes, contents) {
  const names = new Set();
  for (const file of scenes.flatMap(({ files }) => files).filter(({ name }) => isVoice(name))) {
    file.voiceName = collectVoice(file.path, contents);
    names.add(file.voiceName);
  }
  return { count: names.size, bytes: [...names].reduce((sum, name) => sum + contents.get(name).length, 0) };
}

function sceneMediaModule(scenes) {
  if (scenes.length === 0) return EMPTY_SCENE_MEDIA;
  const imports = [];
  const entries = scenes.map((scene) => {
    const files = [];
    const voices = [];
    for (const { name, voiceName } of scene.files) {
      if (voiceName) {
        voices.push(`      ${JSON.stringify(name)}: ${JSON.stringify(voiceName)},`);
        continue;
      }
      const variable = `media${imports.length}`;
      imports.push(`import ${variable} from "./media/${scene.folder}/${name}";`);
      files.push(`      ${JSON.stringify(name)}: ${variable},`);
    }
    const manifest = JSON.stringify(scene.manifest, null, 2).replaceAll("\n", "\n    ");
    const voiceTable = voices.length ? `\n    voices: {\n${voices.join("\n")}\n    },` : "";
    return `  {\n    id: ${JSON.stringify(scene.id)},\n    folder: ${JSON.stringify(scene.folder)},\n    manifest: ${manifest},\n    files: {\n${files.join("\n")}\n    },${voiceTable}\n  },`;
  });
  return `${imports.join("\n")}\n\n${EMPTY_SCENE_MEDIA.replace("= [];\n", `= [\n${entries.join("\n")}\n];\n`)}`;
}

const isPresent = (path) => lstatSync(path, { throwIfNoEntry: false }) !== undefined;
const remove = (path) => rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });

function readJsonIfWhole(file) {
  try {
    return readJson(file);
  } catch {
    return null;
  }
}

const copyWhole = (from, to) => cpSync(from, to, { recursive: true, verbatimSymlinks: true });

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
  if (movedByRename(from, to, rename)) return;
  copyWhole(from, `${to}.partial`);
  renameSync(`${to}.partial`, to);
  remove(from);
}

function moveOutOfStaging(from, to, rename) {
  if (movedByRename(from, to, rename)) return;
  copyWhole(from, to);
  renameSync(from, `${from}.gone`);
  remove(`${from}.gone`);
}

class StagingFolder {
  constructor(space, client, rename) {
    this.root = join(space, STAGING_FOLDER);
    this.next = join(this.root, "next");
    this.previous = join(this.root, "previous");
    this.journal = join(this.root, JOURNAL_FILE);
    this.client = client;
    this.rename = rename;
  }

  replaceGenerated(build) {
    mkdirSync(this.root);
    let result;
    try {
      writeFileSync(join(this.root, OWNER_FILE), JSON.stringify({ pid: process.pid, startedAt: Date.now() }));
      mkdirSync(this.next);
      mkdirSync(this.previous);
      result = build(this.next);
      this.swapIn();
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

  swapIn() {
    const absent = GENERATED_NAMES.filter((name) => !isPresent(join(this.client, name)));
    writeFileSync(this.journal, JSON.stringify({ absent }), { flush: true });
    try {
      for (const name of GENERATED_NAMES) {
        const target = join(this.client, name);
        const kept = join(this.previous, name);
        const made = join(this.next, name);
        if (!absent.includes(name)) moveIntoStaging(target, kept, this.rename);
        if (isPresent(made)) moveOutOfStaging(made, target, this.rename);
      }
      rmSync(this.journal);
    } catch (error) {
      this.restoreAfter(error);
      throw error;
    }
  }

  restoreAfter(failure) {
    try {
      this.restorePrevious();
    } catch (error) {
      throw new Error(`바꿔 넣다가 실패했고(${failure.message}) 이전 파일도 다 되돌리지 못했습니다(${error.message}). ${this.root}를 지우지 말고 같은 명령을 다시 실행하면 먼저 되돌립니다.`, { cause: failure });
    }
  }

  restorePrevious() {
    const { absent = [] } = readJsonIfWhole(this.journal) ?? {};
    for (const name of GENERATED_NAMES) {
      const target = join(this.client, name);
      const kept = join(this.previous, name);
      if (isPresent(kept)) {
        remove(target);
        moveOutOfStaging(kept, target, this.rename);
      } else if (absent.includes(name)) remove(target);
    }
    rmSync(this.journal);
  }

  clearInterruptedRun() {
    if (!isPresent(this.root)) return;
    const ownerFile = join(this.root, OWNER_FILE);
    if (!existsSync(ownerFile) && readdirSync(this.root).length) throw new Error(`이 스크립트가 만들지 않은 폴더가 있어 멈춥니다. 내용을 확인하고 옮겨 주세요: ${this.root}`);
    if (this.isInUse(readJsonIfWhole(ownerFile))) throw new Error(`다른 stage-videos.mjs가 아직 실행 중입니다. 끝난 뒤 다시 실행하세요: ${this.root}`);
    if (existsSync(this.journal)) this.restorePrevious();
    this.clear();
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

function copySceneFiles(scenes, media) {
  for (const { folder, files } of scenes) {
    for (const { name, path, bytes } of files) {
      if (isVoice(name)) continue;
      const target = join(media, folder, name);
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(path, target);
      const copied = statSync(target).size;
      if (copied !== bytes) throw new Error(`영상 파일이 끝까지 복사되지 않았습니다: ${folder}/${name} (${bytes}바이트 중 ${copied}바이트)`);
    }
  }
}

export function stageVideos({ stage, space, source = defaultSource(), stills = join(bundleRoot, "stills"), voice = defaultVoiceSource(), emotion = join(dirname(resolve(voice)), "emotion-v1"), placement = emotionPlacementFile(resolve(space)), rename = renameSync }) {
  const plan = STAGES[stage];
  if (!plan) throw new Error(`지원하지 않는 stage입니다: ${stage} (0, 1, 2, 3, 4 중 선택)`);
  const sourceRoot = resolve(source);
  if (plan.length && !existsSync(sourceRoot)) throw new Error(`영상 폴더가 없습니다: ${sourceRoot}`);
  const client = join(resolve(space), "client", "src");
  if (!existsSync(client)) throw new Error(`스페이스의 client/src 폴더가 없습니다: ${client}`);
  const staging = new StagingFolder(resolve(space), client, rename);
  staging.clearInterruptedRun();
  const emotionKinds = placedEmotionKinds(placement);
  const stillsRoot = resolve(stills);
  const indexFile = join(stillsRoot, "index.json");
  const stillIndex = existsSync(indexFile) ? readJson(indexFile) : {};

  const scenes = [];
  const skipped = [];
  for (const step of plan) {
    const scene = planScene(step, sourceRoot, stillsRoot, stillIndex);
    if (scene) scenes.push(scene);
    else skipped.push(step.folder);
  }
  scenes.sort((left, right) => SCENE_ORDER.indexOf(left.id) - SCENE_ORDER.indexOf(right.id));

  const { result, leftover } = staging.replaceGenerated((next) => {
    copySceneFiles(scenes, join(next, "media"));
    const contents = new Map();
    const sceneVoices = collectSceneVoices(scenes, contents);
    writeFileSync(join(next, "scene-media.ts"), sceneMediaModule(scenes));
    const lineVoices = writeVoiceTable({ source: resolve(voice), target: next, names: spokenLineFiles(resolve(voice)), tableName: "line-voice", exportName: "lineVoice", contents });
    const emotionSounds = writeVoiceTable({ source: resolve(emotion), target: next, names: emotionSoundFiles(resolve(emotion), emotionKinds).names, tableName: "emotion-voice", exportName: "emotionVoice", contents });
    const prerecordedVoices = publishVoices(resolve(space), contents);
    return { sceneVoices, lineVoices, emotionSounds, prerecordedVoices };
  });
  const { sceneVoices, lineVoices, emotionSounds, prerecordedVoices } = result;
  const mediaFiles = scenes.flatMap(({ folder, files }) => files.filter(({ name }) => !isVoice(name)).map(({ name, bytes }) => ({ name: `${folder}/${name}`, bytes })));
  const totalBytes = mediaFiles.reduce((sum, { bytes }) => sum + bytes, 0);

  return {
    stage: String(stage),
    scenes: scenes.map((scene) => scene.folder),
    skipped,
    originalStills: scenes.flatMap((scene) => scene.originalStills),
    totalBytes,
    sceneVoices,
    lineVoices,
    emotionSounds,
    prerecordedVoices,
    missingEmotionKinds: emotionKinds.length > 0 && emotionSounds.count === 0 ? emotionKinds : [],
    overTotalLimit: totalBytes > MAX_TOTAL_MEDIA_BYTES,
    largestFile: mediaFiles
      .reduce((largest, file) => (file.bytes > (largest?.bytes ?? 0) ? file : largest), null),
    leftover,
  };
}

function main() {
  const { values: options } = parseArgs({
    options: {
      source: { type: "string" },
      stills: { type: "string" },
      voice: { type: "string" },
      emotion: { type: "string" },
      placement: { type: "string" },
      space: { type: "string" },
      stage: { type: "string", default: String(DEFAULT_STAGE) },
    },
  });
  if (!options.space) throw new Error("--space <스페이스 폴더>를 지정하세요.");
  const report = stageVideos(options);
  const notice = missingSceneNotice(report.skipped);
  if (notice) console.error(notice);
  if (report.lineVoices.count === 0) console.error("짧은 대사 음성을 찾지 못해 자막만 나옵니다.");
  if (report.missingEmotionKinds.length) console.error("감정 소리 파일을 찾지 못해 영상만 나옵니다.");
  if (report.leftover) console.error(`영상은 넣었지만 임시 폴더를 다 지우지 못했습니다. 다음 실행이 지웁니다: ${report.leftover}`);
  console.log(JSON.stringify(report));
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
