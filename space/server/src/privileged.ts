import { definePrivilegedContracts, definePrivilegedHandlers, z } from "@hatch/space-sdk";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export const VOICE_FILE_NAME = /^(?:turn-\d+-\d+|rp-[a-z0-9]{1,64}-\d+-\d+)\.wav$/;

export const contracts = definePrivilegedContracts({
  readVoice: {
    request: z.object({
      name: z.string().regex(VOICE_FILE_NAME),
      since: z.number().optional(),
    }),
    response: z.object({
      found: z.boolean(),
      audio: z.string(),
      status: z.string().nullable(),
    }),
    timeoutMs: 20_000,
  },
  readUsage: {
    request: z.object({}),
    response: z.object({
      found: z.boolean(),
      json: z.string().nullable(),
    }),
    timeoutMs: 10_000,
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

  async readUsage() {
    const usageFile = join(process.cwd(), "shared", "usage", "state.json");
    const json = readOptionalText(usageFile);
    return {
      found: json !== null,
      json,
    };
  },
});
