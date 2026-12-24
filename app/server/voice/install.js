import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statfsSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { engineEnvironment, OFFICIAL_VOICE_RELEASE, voicePaths } from "./release.js";

const DOWNLOAD_LIMIT_MS = 600_000;
const DOWNLOAD_LIMIT_BYTES = 64 * 1024 * 1024;
const DISK_MARGIN_BYTES = 300 * 1024 * 1024;
const VOICE_FILE_BYTES = 16 * 1024 * 1024;

export class VoiceInstallError extends Error {}

export function thisMachine() {
  return {
    platform: process.platform,
    arch: process.arch,
    glibc: process.report.getReport().header.glibcVersionRuntime ?? null,
  };
}

function isOlder(version, minimum) {
  const [major, minor = 0] = version.split(".").map(Number);
  const [minimumMajor, minimumMinor] = minimum.split(".").map(Number);
  return major < minimumMajor || (major === minimumMajor && minor < minimumMinor);
}

export function unsupportedReason(machine, release = OFFICIAL_VOICE_RELEASE) {
  if (machine.platform !== "linux") return `음성 엔진은 리눅스용만 설치합니다. 지금은 ${machine.platform}입니다.`;
  if (machine.arch !== "x64") return `음성 엔진은 x86-64용만 설치합니다. 지금은 ${machine.arch}입니다.`;
  if (!machine.glibc) return `glibc ${release.minimumGlibc} 이상이 필요한데 glibc가 없습니다 (musl 리눅스는 지원하지 않습니다).`;
  if (isOlder(machine.glibc, release.minimumGlibc)) {
    return `glibc ${release.minimumGlibc} 이상이 필요합니다. 지금은 ${machine.glibc}입니다.`;
  }
  return null;
}

export function diskFreeBytes(directory) {
  const { bavail, bsize } = statfsSync(directory);
  return bavail * bsize;
}

const sha256 = (content) => createHash("sha256").update(content).digest("hex");
const gigabytes = (bytes) => `${(bytes / 1e9).toFixed(2)}GB`;
const sizeOf = (file) => statSync(file, { throwIfNoEntry: false })?.size ?? 0;

async function download(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_LIMIT_MS) }).catch((error) => {
    throw new VoiceInstallError(`받지 못했습니다: ${url} (${error.cause?.code ?? error.message})`);
  });
  if (!response.ok) throw new VoiceInstallError(`받지 못했습니다: ${url} (HTTP ${response.status})`);
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > DOWNLOAD_LIMIT_BYTES) throw new VoiceInstallError(`받은 파일이 너무 큽니다: ${url}`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function checkSignature(staging, release, sshKeygen) {
  const probe = spawnSync(sshKeygen, ["-?"], { stdio: "ignore", windowsHide: true });
  if (probe.error?.code === "ENOENT") return null;
  const sums = await download(`${release.baseUrl}SHA256SUMS`);
  writeFileSync(join(staging, "SHA256SUMS.sig"), await download(`${release.baseUrl}SHA256SUMS.sig`));
  const signers = release.publicKeys.map((key) => `${release.signer} namespaces="${release.namespace}" ${key}\n`);
  writeFileSync(join(staging, "allowed_signers"), signers.join(""));
  const verified = spawnSync(
    sshKeygen,
    ["-Y", "verify", "-f", "allowed_signers", "-I", release.signer, "-n", release.namespace, "-s", "SHA256SUMS.sig"],
    { cwd: staging, input: sums, windowsHide: true },
  );
  if (verified.status !== 0) {
    throw new VoiceInstallError("SHA256SUMS의 서명이 공식 키와 맞지 않아 설치하지 않습니다.");
  }
  return sums.toString("utf8");
}

function listedDigest(sums, name) {
  const entry = sums.split("\n").map((line) => line.trim().split(/\s+\*?/)).find(([, file]) => file === name);
  return entry?.[0] ?? null;
}

function run(command, args, { environment, capture = false, cwd } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env: environment, cwd, stdio: ["ignore", capture ? "pipe" : "inherit", "inherit"], windowsHide: true });
    let output = "";
    child.stdout?.on("data", (data) => (output += data));
    child.on("error", (error) => reject(new VoiceInstallError(`실행하지 못했습니다: ${command} (${error.code ?? error.message})`)));
    child.on("close", (code, signal) => {
      if (code === 0) resolve(output);
      else reject(new VoiceInstallError(`명령이 실패했습니다 (${signal ?? `exit ${code}`}): ${[command, ...args].join(" ")}`));
    });
  });
}

async function installEngine({ paths, release, sshKeygen, engineCommand, environment, log }) {
  mkdirSync(paths.root, { recursive: true, mode: 0o700 });
  const staging = mkdtempSync(join(paths.root, "download-"));
  try {
    const sums = await checkSignature(staging, release, sshKeygen);
    if (sums === null) log("ssh-keygen이 없어 서명 대신 이 묶음에 고정해 둔 sha256으로 확인합니다.");
    else if (listedDigest(sums, release.archive) !== release.archiveSha256) {
      throw new VoiceInstallError("서명된 SHA256SUMS의 값이 이 묶음에 고정한 sha256과 달라 설치하지 않습니다.");
    }
    const archive = await download(`${release.baseUrl}${release.archive}`);
    if (sha256(archive) !== release.archiveSha256) throw new VoiceInstallError("받은 엔진 파일의 sha256이 달라 설치하지 않습니다.");
    writeFileSync(join(staging, release.archive), archive);
    await run("tar", ["-xzf", release.archive], { cwd: staging });
    const unpacked = join(staging, release.folder);
    const binary = join(unpacked, "irodori-cpu");
    if (!existsSync(binary)) throw new VoiceInstallError("엔진 파일 안에 irodori-cpu가 없습니다.");
    chmodSync(binary, 0o755);
    const [command, args] = engineCommand(binary, ["--version"]);
    const version = (await run(command, args, { environment, capture: true })).trim();
    if (version !== `irodori-cpu ${release.version}`) throw new VoiceInstallError(`엔진 버전이 다릅니다: ${version}`);
    mkdirSync(dirname(paths.engineDirectory), { recursive: true });
    rmSync(paths.engineDirectory, { recursive: true, force: true });
    renameSync(unpacked, paths.engineDirectory);
    log(sums === null ? "[통과] 음성 엔진 sha256 확인" : "[통과] 음성 엔진 서명과 sha256 확인");
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

function missingParts({ paths, release, referenceDigest }) {
  const parts = [];
  if (!existsSync(paths.binary)) parts.push({ name: "engine", download: 2_000_000, disk: release.engineDiskBytes });
  for (const [model, file] of [[release.model, paths.model], [release.decoder, paths.decoder]]) {
    if (existsSync(file)) continue;
    const partial = sizeOf(`${file}.part`);
    parts.push({ name: model.name, download: model.downloadBytes - partial, disk: model.diskBytes - partial });
  }
  const madeFrom = existsSync(paths.voiceSource) ? readFileSync(paths.voiceSource, "utf8").trim() : null;
  if (!existsSync(paths.voice) || madeFrom !== referenceDigest) parts.push({ name: "voice", download: 0, disk: VOICE_FILE_BYTES });
  return parts;
}

export async function installVoice({
  home,
  referenceWav,
  release = OFFICIAL_VOICE_RELEASE,
  machine = thisMachine(),
  freeBytes = diskFreeBytes,
  engineCommand = (binary, args) => [binary, args],
  sshKeygen = "ssh-keygen",
  curl = "curl",
  log = console.log,
}) {
  const unsupported = unsupportedReason(machine, release);
  if (unsupported) throw new VoiceInstallError(unsupported);
  if (!existsSync(referenceWav)) throw new VoiceInstallError(`기준 목소리 파일이 없습니다: ${referenceWav}`);
  const paths = voicePaths(home, release);
  const referenceDigest = sha256(readFileSync(referenceWav));
  const missing = missingParts({ paths, release, referenceDigest });
  const needs = (name) => missing.some((part) => part.name === name);
  if (!missing.length) {
    log("음성은 이미 설치되어 있어 새로 받지 않습니다.");
    return { changed: false };
  }
  const total = (key) => missing.reduce((sum, part) => sum + Math.max(0, part[key]), 0);
  log(`음성을 설치합니다. 새로 받을 용량 약 ${gigabytes(total("download"))}, 저장 위치: ${paths.root}`);
  mkdirSync(paths.modelDirectory, { recursive: true, mode: 0o700 });
  const required = total("disk") + DISK_MARGIN_BYTES;
  const free = freeBytes(paths.root);
  if (free < required) {
    throw new VoiceInstallError(`디스크 여유가 모자랍니다. 필요 ${gigabytes(required)}, 남은 공간 ${gigabytes(free)} (${paths.root})`);
  }
  if ((needs(release.model.name) || needs(release.decoder.name)) && spawnSync(curl, ["--version"], { stdio: "ignore" }).error) {
    throw new VoiceInstallError("모델을 받으려면 curl이 필요합니다.");
  }
  const environment = engineEnvironment(process.env, paths);
  if (needs("engine")) await installEngine({ paths, release, sshKeygen, engineCommand, environment, log });
  const engine = (args) => {
    const [command, commandArgs] = engineCommand(paths.binary, args);
    return run(command, commandArgs, { environment });
  };
  for (const [model, file] of [[release.model, paths.model], [release.decoder, paths.decoder]]) {
    if (!needs(model.name)) continue;
    await engine(["pull", model.name]);
    if (!existsSync(file)) throw new VoiceInstallError(`받은 모델이 예상한 위치에 없습니다: ${file}`);
    log(`[통과] 모델 ${model.name}`);
  }
  if (needs("voice")) {
    const partial = join(paths.root, "partial.voice.gguf");
    rmSync(partial, { force: true });
    await engine(["voice", referenceWav, partial]);
    if (!sizeOf(partial)) throw new VoiceInstallError("목소리 파일이 만들어지지 않았습니다.");
    renameSync(partial, paths.voice);
    writeFileSync(paths.voiceSource, `${referenceDigest}\n`);
    log("[통과] 목소리 파일");
  }
  return { changed: true };
}
