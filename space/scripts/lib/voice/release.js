import { existsSync } from "node:fs";
import { join } from "node:path";

const ENGINE_VERSION = "0.2.1";
const ENGINE_FOLDER = `irodori-cpu-${ENGINE_VERSION}-linux-x64`;

export const OFFICIAL_VOICE_RELEASE = Object.freeze({
  version: ENGINE_VERSION,
  baseUrl: `https://github.com/nyosegawa/irodori-cpu/releases/download/v${ENGINE_VERSION}/`,
  folder: ENGINE_FOLDER,
  archive: `${ENGINE_FOLDER}.tar.gz`,
  archiveSha256: "536ce2c9130ad984146b5cc87dc073e5e08a3a456c22694e6a162f185af539fd",
  signer: "irodori-cpu",
  namespace: "irodori-cpu-release",
  publicKeys: Object.freeze([
    "ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTYAAABBBJshUQ+UoI/tJT8wYznnPOiujowTSa3/4a1W+jafzChcA1i/Ajzd9nhfwwkBbKU9uhumeG63irNZv8Ppn4XJJYs=",
    "ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTYAAABBBIOLA8dMs9833N9xwf5FEcizq3B5qDabim/hhlKAB1dvHxDZ64bJC9obnuBhwz5/wpelsYshUu6BessLEl4E2LY=",
  ]),
  minimumGlibc: "2.34",
  engineDiskBytes: 16 * 1024 * 1024,
  model: Object.freeze({
    name: "irodori-tts-v5-mf",
    path: "sakasegawa--Irodori-TTS-v5-Small-MF-GGUF/4f490910588f6ca63165a397c822f7435d438830bbcbb68b36682c96b163d507/Irodori-TTS-1.3B-MF-v5-Q8_0.gguf",
    downloadBytes: 1_647_491_296,
    diskBytes: 1_647_491_296,
  }),
  decoder: Object.freeze({
    name: "fast-24k",
    path: "Aratako--Semantic-DACVAE-Japanese-32dim-Fast-Decoder/33e334342605e2ae3374aea0a0da0b47a51da34c9f883fe07278762a8584db35/fast-24k.gguf",
    downloadBytes: 36_979_464,
    diskBytes: 2 * 36_979_464,
  }),
});

export const VOICE_NAME = "design-a";
export const DECODERS = Object.freeze(["fast-24k", "original"]);
export const DEFAULT_DECODER = DECODERS[0];
const SYNTHESIS_THREADS = "2";

export function voicePaths(home, release = OFFICIAL_VOICE_RELEASE) {
  const root = join(home, "voice");
  const engineDirectory = join(root, "engine", release.folder);
  const modelDirectory = join(root, "models");
  return {
    root,
    engineDirectory,
    binary: join(engineDirectory, "irodori-cpu"),
    modelDirectory,
    model: join(modelDirectory, release.model.path),
    decoder: join(modelDirectory, release.decoder.path),
    voice: join(root, `${VOICE_NAME}.voice.gguf`),
    voiceSource: join(root, `${VOICE_NAME}.source.sha256`),
  };
}

export function engineEnvironment(environment, paths) {
  const { MUSE_ROOM_PASSWORD, ...inherited } = environment;
  return { ...inherited, SPEECH_MODEL_DIR: paths.modelDirectory };
}

export function launchPlan({ home, enabled, decoder, environment, release = OFFICIAL_VOICE_RELEASE }) {
  if (!enabled) return { state: "off", reason: "설정에서 음성을 껐습니다." };
  if (!DECODERS.includes(decoder)) {
    return { state: "failed", reason: `voiceDecoder는 ${DECODERS.join(" 또는 ")} 중 하나여야 합니다: ${decoder}` };
  }
  const paths = voicePaths(home, release);
  const needed = [paths.binary, paths.model, paths.voice, ...(decoder === release.decoder.name ? [paths.decoder] : [])];
  if (!needed.every((file) => existsSync(file))) {
    return { state: "missing", reason: "음성이 설치되지 않았습니다. speak-turn.mjs --install로 설치할 수 있습니다." };
  }
  return {
    command: paths.binary,
    args: ["worker", paths.model, "--threads", SYNTHESIS_THREADS, "--precision", "int8", "--add-voice", `${VOICE_NAME}=${paths.voice}`],
    environment: engineEnvironment(environment, paths),
  };
}
