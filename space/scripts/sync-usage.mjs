#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { loadUsageModules } from "./lib-paths.mjs";
import { writeFileAtomically, writeFileIfChanged } from "./space-files.mjs";

const VOLATILE_USAGE_KEYS = ["now", "readAt", "refreshableAt", "reading"];

function sameUsage(before, after) {
  const comparable = (text) => JSON.stringify(JSON.parse(text), (key, value) => (VOLATILE_USAGE_KEYS.includes(key) ? undefined : value));
  try {
    return comparable(before) === comparable(after);
  } catch {
    return false;
  }
}

export function publishUsageSnapshot(outFile, snapshot, { onlyWhenChanged = true } = {}) {
  const content = JSON.stringify(snapshot, null, 2);
  if (onlyWhenChanged) return writeFileIfChanged(outFile, content, sameUsage);
  writeFileAtomically(outFile, content);
  return true;
}

export async function runUsageSync({ spaceDir, homeDir, once = true, locate, clock } = {}) {
  const { createUsageService, READ_INTERVAL_MS } = await loadUsageModules();
  const usageDataDir = join(homeDir, "apps", "usage");
  const outFile = join(spaceDir, "shared", "usage", "state.json");
  const service = createUsageService(usageDataDir, {
    ...(locate ? { locate } : {}),
    ...(clock ? { clock } : {}),
  });

  const publishSnapshot = () => {
    const snapshot = service.state();
    publishUsageSnapshot(outFile, snapshot, { onlyWhenChanged: !once });
    return snapshot;
  };

  if (once) {
    await service.refresh();
    const snapshot = publishSnapshot();
    service.stop();
    return { outFile, snapshot };
  }

  await service.refresh();
  publishSnapshot();
  const timer = setInterval(() => {
    void service.refresh().then(publishSnapshot);
  }, READ_INTERVAL_MS);

  const stop = () => {
    clearInterval(timer);
    service.stop();
  };
  process.on("SIGINT", () => {
    stop();
    process.exit(0);
  });
  process.on("SIGTERM", () => {
    stop();
    process.exit(0);
  });
  return { outFile, stop };
}

async function main() {
  const { values: options } = parseArgs({
    options: {
      space: { type: "string" },
      home: { type: "string", default: join(homedir(), ".muse-room") },
      once: { type: "boolean", default: false },
      daemon: { type: "boolean", default: false },
    },
  });
  if (!options.space) throw new Error("--space <스페이스 폴더>가 필요합니다.");
  const once = options.daemon ? false : true;
  const result = await runUsageSync({
    spaceDir: resolve(options.space),
    homeDir: resolve(options.home),
    once,
  });
  if (once) console.log(JSON.stringify({ ok: true, outFile: result.outFile, supported: result.snapshot.supported }));
}

const isEntrypoint = process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url));
if (isEntrypoint) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
