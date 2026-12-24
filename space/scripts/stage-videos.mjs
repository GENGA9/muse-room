#!/usr/bin/env node
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

export const MAX_BUNDLE_FILE_BYTES = 16_777_216;
export const TESTED_MEDIA_BYTES = 138_000_000;
export const EMPTY_SCENE_MEDIA = `export interface SceneMediaEntry {
  id: string;
  folder: string;
  manifest: unknown;
  files: Record<string, string>;
}

export const sceneMedia: readonly SceneMediaEntry[] = [];
`;

const SCENE_ORDER = ["close", "seated", "prone"];
const CLOSE = { id: "close", folder: "v2" };
const PRONE = { id: "prone", folder: "prone-v1" };
const SEATED = { id: "seated", folder: "seated-v1" };
const STAGES = {
  0: [],
  1: [{ ...CLOSE, idleOnly: true }],
  2: [CLOSE],
  3: [CLOSE, PRONE],
  4: [CLOSE, PRONE, SEATED],
};

const bundleRoot = fileURLToPath(new URL("../", import.meta.url));
const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const readJson = (file) => JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));

export function defaultSource(root = bundleRoot) {
  const own = join(root, "media", "home-clips");
  return existsSync(own) ? own : resolve(root, "../web/home-clips");
}

function manifestFileNames(manifest) {
  const names = [manifest.poster];
  for (const clip of Object.values(manifest.clips ?? {})) {
    names.push(clip.file, ...(clip.variants ?? []), clip.enter, clip.exit);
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
    files.push({ ...chosen, bytes });
  }
  return { id: step.id, folder: step.folder, manifest, files, originalStills };
}

export function sceneMediaModule(scenes) {
  if (scenes.length === 0) return EMPTY_SCENE_MEDIA;
  const imports = [];
  const entries = scenes.map((scene) => {
    const table = scene.files.map(({ name }) => {
      const variable = `media${imports.length}`;
      imports.push(`import ${variable} from "./media/${scene.folder}/${name}";`);
      return `      ${JSON.stringify(name)}: ${variable},`;
    });
    const manifest = JSON.stringify(scene.manifest, null, 2).replaceAll("\n", "\n    ");
    return `  {\n    id: ${JSON.stringify(scene.id)},\n    folder: ${JSON.stringify(scene.folder)},\n    manifest: ${manifest},\n    files: {\n${table.join("\n")}\n    },\n  },`;
  });
  return `${imports.join("\n")}\n\n${EMPTY_SCENE_MEDIA.replace("= [];\n", `= [\n${entries.join("\n")}\n];\n`)}`;
}

export function stageVideos({ stage, space, source = defaultSource(), stills = join(bundleRoot, "stills") }) {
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
      const target = join(media, scene.folder, file.name);
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(file.path, target);
      totalBytes += file.bytes;
    }
  }
  writeFileSync(join(client, "scene-media.ts"), sceneMediaModule(scenes));

  return {
    stage: String(stage),
    scenes: scenes.map((scene) => scene.folder),
    skipped,
    originalStills: scenes.flatMap((scene) => scene.originalStills),
    totalBytes,
    overTestedTotal: totalBytes >= TESTED_MEDIA_BYTES,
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
      space: { type: "string" },
      stage: { type: "string", default: "1" },
    },
  });
  if (!options.space) throw new Error("--space <스페이스 폴더>를 지정하세요.");
  console.log(JSON.stringify(stageVideos(options)));
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
