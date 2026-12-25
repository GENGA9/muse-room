#!/usr/bin/env node
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

export const MAX_BUNDLE_FILE_BYTES = 16_777_216;
export const MAX_TOTAL_MEDIA_BYTES = 2_000_000_000;
export const DEFAULT_STAGE = 3;
export const EMPTY_SCENE_MEDIA = `export interface SceneMediaEntry {
  id: string;
  folder: string;
  manifest: unknown;
  files: Record<string, string>;
}

export const sceneMedia: readonly SceneMediaEntry[] = [];
`;

export const SPOKEN_LINE_GROUPS = ["wake", "todo", "chat", "pat", "ribbon", "leanin", "flustered", "pout", "forgive"];
const SPOKEN_LINE_FILE = new RegExp(`^(?:${SPOKEN_LINE_GROUPS.join("|")})-\\d+\\.wav$`);

export const EMOTION_KINDS = ["laugh", "giggle", "surprise", "shy", "think", "content", "sigh", "hum"];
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

function stageVoiceModules({ source, client, names, folderName, exportName, label }) {
  const folder = join(client, folderName);
  rmSync(folder, { recursive: true, force: true });
  let bytes = 0;
  const rows = names.map((name) => {
    const content = readFileSync(join(source, name));
    const id = name.slice(0, -".wav".length);
    const module = `export default "data:audio/wav;base64,${content.toString("base64")}";\n`;
    if (module.length > MAX_BUNDLE_FILE_BYTES) throw new Error(`번들 파일 한도 ${MAX_BUNDLE_FILE_BYTES}바이트를 넘는 ${label}입니다: ${name}`);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, `${id}.ts`), module);
    bytes += content.length;
    return `  ${JSON.stringify(name)}: () => import("./${folderName}/${id}"),\n`;
  });
  const table = rows.length ? `{\n${rows.join("")}}` : "{}";
  writeFileSync(join(client, `${folderName}.ts`), `import type { LineVoiceFiles } from "./viewer-entry";\n\nexport const ${exportName}: LineVoiceFiles = ${table};\n`);
  return { count: names.length, bytes };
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

export function sceneMediaModule(scenes) {
  if (scenes.length === 0) return EMPTY_SCENE_MEDIA;
  const imports = [];
  const entries = scenes.map((scene) => {
    const table = scene.files.map(({ name, path }) => {
      if (isVoice(name)) return `      ${JSON.stringify(name)}: "data:audio/wav;base64,${readFileSync(path).toString("base64")}",`;
      const variable = `media${imports.length}`;
      imports.push(`import ${variable} from "./media/${scene.folder}/${name}";`);
      return `      ${JSON.stringify(name)}: ${variable},`;
    });
    const manifest = JSON.stringify(scene.manifest, null, 2).replaceAll("\n", "\n    ");
    return `  {\n    id: ${JSON.stringify(scene.id)},\n    folder: ${JSON.stringify(scene.folder)},\n    manifest: ${manifest},\n    files: {\n${table.join("\n")}\n    },\n  },`;
  });
  return `${imports.join("\n")}\n\n${EMPTY_SCENE_MEDIA.replace("= [];\n", `= [\n${entries.join("\n")}\n];\n`)}`;
}

export function stageVideos({ stage, space, source = defaultSource(), stills = join(bundleRoot, "stills"), voice = defaultVoiceSource(), emotion = join(dirname(resolve(voice)), "emotion-v1"), placement = emotionPlacementFile(resolve(space)) }) {
  const plan = STAGES[stage];
  if (!plan) throw new Error(`지원하지 않는 stage입니다: ${stage} (0, 1, 2, 3, 4 중 선택)`);
  const sourceRoot = resolve(source);
  if (plan.length && !existsSync(sourceRoot)) throw new Error(`영상 폴더가 없습니다: ${sourceRoot}`);
  const client = join(resolve(space), "client", "src");
  if (!existsSync(client)) throw new Error(`스페이스의 client/src 폴더가 없습니다: ${client}`);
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

  const media = join(client, "media");
  rmSync(media, { recursive: true, force: true });
  let totalBytes = 0;
  for (const scene of scenes) {
    for (const file of scene.files) {
      totalBytes += file.bytes;
      if (isVoice(file.name)) continue;
      const target = join(media, scene.folder, file.name);
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(file.path, target);
    }
  }
  writeFileSync(join(client, "scene-media.ts"), sceneMediaModule(scenes));
  const lineVoices = stageVoiceModules({ source: resolve(voice), client, names: spokenLineFiles(resolve(voice)), folderName: "line-voice", exportName: "lineVoice", label: "대사 음성" });
  const emotionKinds = placedEmotionKinds(placement);
  const emotionSounds = stageVoiceModules({ source: resolve(emotion), client, names: emotionSoundFiles(resolve(emotion), emotionKinds).names, folderName: "emotion-voice", exportName: "emotionVoice", label: "감정 소리" });

  return {
    stage: String(stage),
    scenes: scenes.map((scene) => scene.folder),
    skipped,
    originalStills: scenes.flatMap((scene) => scene.originalStills),
    totalBytes,
    lineVoices,
    emotionSounds,
    missingEmotionKinds: emotionKinds.length > 0 && emotionSounds.count === 0 ? emotionKinds : [],
    overTotalLimit: totalBytes > MAX_TOTAL_MEDIA_BYTES,
    largestFile: scenes
      .flatMap((scene) => scene.files.map(({ name, bytes }) => ({ name: `${scene.folder}/${name}`, bytes })))
      .reduce((largest, file) => (file.bytes > (largest?.bytes ?? 0) ? file : largest), null),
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
