#!/usr/bin/env node
import { readFileSync, realpathSync } from "node:fs";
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

function readLastCheck(file) {
  try {
    const { readAt } = JSON.parse(readFileSync(file, "utf8"));
    return Number.isFinite(readAt) ? readAt : null;
  } catch {
    return null;
  }
}

function isUsageFresh(outFile, checkFile, now, interval) {
  const readAt = readLastCheck(outFile);
  if (readAt === null) return false;
  const isRecent = (at) => at !== null && at <= now && now - at <= interval;
  return isRecent(readAt) || isRecent(readLastCheck(checkFile));
}

export async function runUsageSync({ spaceDir, homeDir, once = true, ifStale = false, locate, clock = Date.now, report } = {}) {
  const { createUsageService, READ_INTERVAL_MS } = await loadUsageModules();
  const usageDataDir = join(homeDir, "apps", "usage");
  const usageDir = join(spaceDir, "shared", "usage");
  const outFile = join(usageDir, "state.json");
  const checkFile = join(usageDir, "checked-at.json");
  if (once && ifStale && isUsageFresh(outFile, checkFile, clock(), READ_INTERVAL_MS)) return;

  const service = createUsageService(usageDataDir, {
    locate,
    clock,
    report,
  });

  const publishSnapshot = () => {
    const snapshot = service.state();
    if (once && ifStale && !Number.isFinite(snapshot.readAt)) return snapshot;
    const changed = publishUsageSnapshot(outFile, snapshot, { onlyWhenChanged: !once });
    if (!once && !changed && Number.isFinite(snapshot.readAt)) {
      try {
        writeFileIfChanged(checkFile, JSON.stringify({ readAt: snapshot.readAt }));
      } catch {}
    }
    return snapshot;
  };

  if (once) {
    try {
      await service.refresh();
      return { outFile, snapshot: publishSnapshot() };
    } finally {
      service.stop();
    }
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
