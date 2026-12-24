import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const scriptsDirectory = dirname(fileURLToPath(import.meta.url));

function findServerRoot() {
  const candidates = [
    join(scriptsDirectory, "lib"),
    resolve(scriptsDirectory, "../../../avatar-viewer/server"),
    resolve(scriptsDirectory, "../../server-lib"),
  ];
  for (const candidate of candidates) {
    if (existsSync(join(candidate, "voice", "engine.js"))) return candidate;
  }
  throw new Error(`음성/사용량 서버 모듈을 찾을 수 없습니다: ${candidates.join(", ")}`);
}

export async function loadVoiceModules() {
  const root = findServerRoot();
  const [engineMod, releaseMod, installMod] = await Promise.all([
    import(pathToFileURL(join(root, "voice", "engine.js")).href),
    import(pathToFileURL(join(root, "voice", "release.js")).href),
    import(pathToFileURL(join(root, "voice", "install.js")).href),
  ]);
  return {
    CpuVoiceEngine: engineMod.CpuVoiceEngine,
    DEFAULT_DECODER: releaseMod.DEFAULT_DECODER,
    OFFICIAL_VOICE_RELEASE: releaseMod.OFFICIAL_VOICE_RELEASE,
    launchPlan: releaseMod.launchPlan,
    installVoice: installMod.installVoice,
  };
}

export async function loadUsageModules() {
  const root = findServerRoot();
  const [serviceMod, commandMod, historyMod, parseMod] = await Promise.all([
    import(pathToFileURL(join(root, "usage", "service.js")).href),
    import(pathToFileURL(join(root, "usage", "command.js")).href),
    import(pathToFileURL(join(root, "usage", "history.js")).href),
    import(pathToFileURL(join(root, "usage", "parse.js")).href),
  ]);
  return {
    createUsageService: serviceMod.createUsageService,
    READ_INTERVAL_MS: serviceMod.READ_INTERVAL_MS,
    locateCommand: commandMod.locateCommand,
    createUsageHistory: historyMod.createUsageHistory,
    parseStatus: parseMod.parseStatus,
  };
}
