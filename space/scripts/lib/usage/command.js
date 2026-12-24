import { execFile } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";

export const COMMAND_NAME = "subscription-status";
export const FALLBACK_PATH = "/opt/hatch/bin/subscription-status";
export const COMMAND_TIMEOUT_MS = 10_000;
export const MAX_OUTPUT_BYTES = 64 * 1024;

function isRunnable(file) {
  try {
    if (!statSync(file).isFile()) return false;
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function locateCommand(environment, fallback = FALLBACK_PATH) {
  const folders = (environment.PATH ?? environment.Path ?? "").split(delimiter).filter((folder) => isAbsolute(folder));
  const file = [...folders.map((folder) => join(folder, COMMAND_NAME)), fallback].find(isRunnable);
  return file ? { file, args: ["status"] } : null;
}

export function runCommand({ file, args }, { timeoutMs = COMMAND_TIMEOUT_MS, signal } = {}) {
  return new Promise((done, fail) => {
    const child = execFile(
      file,
      args,
      { timeout: timeoutMs, killSignal: "SIGKILL", maxBuffer: MAX_OUTPUT_BYTES, windowsHide: true, encoding: "utf8", signal },
      (error, stdout) => (error ? fail(error) : done(stdout)),
    );
    child.stdin?.on("error", () => {});
    child.stdin?.end();
  });
}
