import { definePrivilegedContracts, definePrivilegedHandlers, z } from "@hatch/space-sdk";
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export const contracts = definePrivilegedContracts({
  readVoice: {
    request: z.object({
      name: z.string().regex(/^(?:turn-\d+-\d+|rp-[a-z0-9]{1,64}-\d+-\d+)\.wav$/),
      since: z.number().optional(),
    }),
    response: z.object({
      found: z.boolean(),
      audio: z.string(),
      status: z.string().nullable(),
    }),
    timeoutMs: 20_000,
  },
  readPrerecordedVoice: {
    request: z.object({
      name: z.string().length(68).regex(/^[0-9a-f]{64}\.wav$/),
    }),
    response: z.object({
      found: z.boolean(),
      audio: z.string(),
    }),
    timeoutMs: 20_000,
  },
  readVoiceStatus: {
    request: z.object({}),
    response: z.object({
      json: z.string().nullable(),
    }),
    timeoutMs: 10_000,
  },
  readUsage: {
    request: z.object({}),
    response: z.object({
      found: z.boolean(),
      json: z.string().nullable(),
    }),
    timeoutMs: 10_000,
  },
  listMaids: {
    request: z.object({}),
    response: z.object({
      entries: z.array(
        z.object({
          id: z.string(),
          json: z.string().nullable(),
          files: z.array(z.string()),
          clipsJson: z.string().nullable(),
          clipFiles: z.array(z.string()),
        }),
      ),
      skipped: z.array(z.object({ id: z.string(), reason: z.string() })),
    }),
    timeoutMs: 10_000,
  },
  readMaidPicture: {
    request: z.object({
      id: z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/),
      revision: z.string().regex(/^[0-9a-f]{16}$/),
      scene: z.string().regex(/^(?:normal|smile|shy|surprised|sad|angry|talk|blink)$/),
    }),
    response: z.object({
      found: z.boolean(),
      type: z.string(),
      data: z.string(),
      problem: z.string().nullable(),
    }),
    timeoutMs: 20_000,
  },
  readMaidClip: {
    request: z.object({
      id: z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/),
      pictures: z.string().regex(/^[0-9a-f]{16}$/),
      scene: z.string().regex(/^(?:normal|smile|shy|surprised|sad|angry|talk)$/),
      revision: z.string().regex(/^[0-9a-f]{16}$/),
    }),
    response: z.object({
      found: z.boolean(),
      type: z.string(),
      data: z.string(),
      problem: z.string().nullable(),
    }),
    timeoutMs: 30_000,
  },
  readRoleplayCard: {
    request: z.object({
      card: z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/),
    }),
    response: z.object({
      json: z.string().nullable(),
      problem: z.string().nullable(),
    }),
    timeoutMs: 20_000,
  },
  listRoleplayPictures: {
    request: z.object({}),
    response: z.object({
      backgrounds: z.array(z.string()),
      portraits: z.array(z.string()),
    }),
    timeoutMs: 10_000,
  },
  readRoleplayPicture: {
    request: z.object({
      kind: z.enum(["backgrounds", "portraits"]),
      id: z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/),
    }),
    response: z.object({
      found: z.boolean(),
      type: z.string(),
      data: z.string(),
      problem: z.string().nullable(),
    }),
    timeoutMs: 20_000,
  },
});

function readOptionalText(filePath: string): string | null {
  try {
    return readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
}

const MAX_VOICE_BYTES = 8 * 1024 * 1024;
const VOICE_FAILED = '{"state":"error"}';
const NO_PRERECORDED_VOICE = { found: false, audio: "" };

function readPrerecordedFile(name: string): Buffer | null {
  if (name.length !== 68 || !/^[0-9a-f]{64}\.wav$/.test(name)) return null;
  const directory = join(process.cwd(), "shared", "prerecorded-voice");
  const path = join(directory, name);
  if (!lstatSync(directory, { throwIfNoEntry: false })?.isDirectory()) return null;
  const entry = lstatSync(path, { throwIfNoEntry: false });
  if (!entry?.isFile() || entry.size === 0 || entry.size > MAX_VOICE_BYTES) return null;
  const content = readFileSync(path);
  return content.length === 0 || content.length > MAX_VOICE_BYTES ? null : content;
}

function currentStatus(filePath: string, since: number | undefined): string | null {
  const raw = readOptionalText(filePath);
  if (raw === null || since === undefined) return raw;
  try {
    const at = Date.parse(JSON.parse(raw).at);
    return at < since ? null : raw;
  } catch {
    return raw;
  }
}

const MAID_ID = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;
const MAID_REVISION = /^[0-9a-f]{16}$/;
const MAID_PICTURE = /^(?:normal|smile|shy|surprised|sad|angry|talk|blink)\.(?:png|jpeg|jpg|webp)$/;
const MAID_PICTURE_TYPES = ["png", "jpeg", "jpg", "webp"];
const MAX_MAIDS = 60;
const MAX_MAID_JSON_BYTES = 16 * 1024;
const MAX_PICTURE_BYTES = 8 * 1024 * 1024;
const MAID_CLIP = /^(?:normal|smile|shy|surprised|sad|angry|talk)-[0-9a-f]{16}\.mp4$/;
const MAX_CLIP_BYTES = 8 * 1024 * 1024;
const MAX_CLIPS_JSON_BYTES = 16 * 1024;

const maidsDirectory = () => join(process.cwd(), "shared", "maids");

function filesIn(directory: string): string[] {
  try {
    return readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
}

function sizeOf(filePath: string): number {
  return statSync(filePath, { throwIfNoEntry: false })?.size ?? 0;
}

function revisionOf(json: string): string | null {
  try {
    const { revision } = JSON.parse(json);
    return typeof revision === "string" && MAID_REVISION.test(revision) ? revision : null;
  } catch {
    return null;
  }
}

function maidFolderNames(): string[] {
  try {
    return readdirSync(maidsDirectory(), { withFileTypes: true })
      .filter((entry) => !entry.isFile() && !entry.name.startsWith("."))
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
}

function unusableFolder(name: string): string | null {
  const home = join(maidsDirectory(), name);
  if (!lstatSync(home, { throwIfNoEntry: false })?.isDirectory()) return "실제 폴더가 아니라 링크라서 읽지 않습니다.";
  if (!MAID_ID.test(name)) return "폴더 이름은 영어 소문자·숫자·붙임표(-) 1~32자여야 합니다.";
  return existsSync(join(home, "maid.json")) ? null : "maid.json이 없습니다.";
}

function maidEntry(id: string) {
  const home = join(maidsDirectory(), id);
  const manifest = join(home, "maid.json");
  const json = sizeOf(manifest) <= MAX_MAID_JSON_BYTES ? (readOptionalText(manifest)?.replace(/^\uFEFF/, "") ?? null) : null;
  const revision = json === null ? null : revisionOf(json);
  const files = revision === null ? [] : filesIn(join(home, revision)).filter((name) => MAID_PICTURE.test(name));
  return { id, json, files, ...maidClips(home, revision) };
}

function maidClips(home: string, revision: string | null) {
  const folder = revision === null ? null : join(home, "clips", revision);
  const manifest = folder && join(folder, "clips.json");
  const clipsJson = manifest && sizeOf(manifest) <= MAX_CLIPS_JSON_BYTES ? readOptionalText(manifest) : null;
  const clipFiles = folder && clipsJson !== null ? filesIn(folder).filter((name) => MAID_CLIP.test(name)) : [];
  return { clipsJson, clipFiles };
}

function pictureType(content: Buffer): string | null {
  if (content.toString("latin1", 0, 8) === "\x89PNG\r\n\x1a\n") return "image/png";
  if (content.toString("latin1", 0, 3) === "\xff\xd8\xff") return "image/jpeg";
  if (content.toString("latin1", 0, 4) === "RIFF" && content.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  return null;
}

function isMp4(content: Buffer): boolean {
  return content.toString("latin1", 4, 8) === "ftyp";
}

const MAX_CARD_BYTES = 2 * 1024 * 1024;
const ROLEPLAY_PICTURE = /^([a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?)\.(?:png|jpeg|jpg|webp)$/;

const roleplayPictures = (kind: string) => join(process.cwd(), "shared", "roleplay-art", kind);

function roleplayPictureIds(kind: string): string[] {
  return filesIn(roleplayPictures(kind)).flatMap((name) => ROLEPLAY_PICTURE.exec(name)?.[1] ?? []);
}

function readPictureFile(directory: string, name: string) {
  const file = MAID_PICTURE_TYPES.map((type) => join(directory, `${name}.${type}`)).find((path) => lstatSync(path, { throwIfNoEntry: false })?.isFile());
  if (file === undefined) return noPicture("missing");
  if (sizeOf(file) > MAX_PICTURE_BYTES) return noPicture("too-large");
  const content = readFileSync(file);
  const type = pictureType(content);
  if (type === null) return noPicture("not-a-picture");
  return { found: true, type, data: content.toString("base64"), problem: null };
}

const noPicture = (problem: string) => ({ found: false, type: "", data: "", problem });

export const handlers = definePrivilegedHandlers(contracts, {
  async readVoice({ name, since }) {
    const voiceDirectory = join(process.cwd(), "shared", "voice");
    const targetFile = join(voiceDirectory, name);
    if (existsSync(targetFile)) {
      if (statSync(targetFile).size > MAX_VOICE_BYTES) return { found: false, audio: "", status: VOICE_FAILED };
      return {
        found: true,
        audio: readFileSync(targetFile).toString("base64"),
        status: null,
      };
    }
    return {
      found: false,
      audio: "",
      status: existsSync(join(voiceDirectory, name.replace(/\.wav$/, ".failed")))
        ? VOICE_FAILED
        : currentStatus(join(voiceDirectory, "status.json"), since),
    };
  },

  async readVoiceStatus() {
    return { json: readOptionalText(join(process.cwd(), "shared", "voice", "status.json")) };
  },

  async readPrerecordedVoice({ name }) {
    try {
      const content = readPrerecordedFile(name);
      return content ? { found: true, audio: content.toString("base64") } : NO_PRERECORDED_VOICE;
    } catch {
      return NO_PRERECORDED_VOICE;
    }
  },

  async readUsage() {
    const usageFile = join(process.cwd(), "shared", "usage", "state.json");
    const json = readOptionalText(usageFile);
    return {
      found: json !== null,
      json,
    };
  },

  async listMaids() {
    const names = maidFolderNames();
    const usable = names.filter((name) => unusableFolder(name) === null);
    return {
      entries: usable.slice(0, MAX_MAIDS).map(maidEntry),
      skipped: [
        ...names.flatMap((id) => {
          const reason = unusableFolder(id);
          return reason === null ? [] : [{ id, reason }];
        }),
        ...usable.slice(MAX_MAIDS).map((id) => ({ id, reason: `메이드는 ${MAX_MAIDS}명까지만 보입니다.` })),
      ],
    };
  },

  async readMaidPicture({ id, revision, scene }) {
    return readPictureFile(join(maidsDirectory(), id, revision), scene);
  },

  async readMaidClip({ id, pictures, scene, revision }) {
    const file = join(maidsDirectory(), id, "clips", pictures, `${scene}-${revision}.mp4`);
    if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) return noPicture("missing");
    if (sizeOf(file) > MAX_CLIP_BYTES) return noPicture("too-large");
    const content = readFileSync(file);
    if (!isMp4(content)) return noPicture("not-a-video");
    return { found: true, type: "video/mp4", data: content.toString("base64"), problem: null };
  },

  async readRoleplayCard({ card }) {
    const file = join(process.cwd(), "shared", "roleplay-cards", `${card}.json`);
    if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) return { json: null, problem: "missing" };
    if (sizeOf(file) > MAX_CARD_BYTES) return { json: null, problem: "too-large" };
    return { json: readFileSync(file, "utf8").replace(/^\uFEFF/, ""), problem: null };
  },

  async listRoleplayPictures() {
    return { backgrounds: roleplayPictureIds("backgrounds"), portraits: roleplayPictureIds("portraits") };
  },

  async readRoleplayPicture({ kind, id }) {
    return readPictureFile(roleplayPictures(kind), id);
  },
});
