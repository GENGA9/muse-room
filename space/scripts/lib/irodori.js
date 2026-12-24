import { readFile, stat } from "node:fs/promises";
import { extname } from "node:path";

const CHECKPOINT = "Aratako/Irodori-TTS-500M-v3";
const SAMPLING_STEPS = 40;
const TRANSFER_TIMEOUT_MS = 30_000;
const GENERATION_TIMEOUT_MS = 600_000;

export class SayError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function generationInputs(text, seed, reference) {
  return [
    CHECKPOINT,
    "cuda",
    "fp32",
    "cuda",
    "fp32",
    text,
    reference,
    null,
    "",
    SAMPLING_STEPS,
    1,
    seed === undefined ? "" : String(seed),
    "",
    1.0,
    "linear",
    -1.0,
    "independent",
    3.0,
    5.0,
    "",
    0.5,
    1.0,
    true,
    "",
    "",
    "",
    "",
    "0.9",
    "",
    "",
  ];
}

function audioUrlOf(output) {
  if (typeof output !== "object" || output === null) return null;
  return output.url || audioUrlOf(output.value);
}

async function request(url, options, timeoutMs) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 300);
    throw new SayError(502, `Irodori-TTS HTTP ${response.status}: ${detail}`);
  }
  return response;
}

async function readCompletion(stream) {
  const decoder = new TextDecoder();
  let pending = "";
  let event = null;
  for await (const chunk of stream) {
    const lines = (pending + decoder.decode(chunk, { stream: true })).split("\n");
    pending = lines.pop();
    for (const line of lines.map((raw) => raw.replace(/\r$/, ""))) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:") && event === "complete") return JSON.parse(line.slice(5));
      else if (line.startsWith("data:") && event === "error") {
        throw new SayError(502, `Irodori-TTS 생성 오류: ${line.slice(5).trim()} (Irodori 로그를 확인하세요)`);
      }
    }
  }
  throw new SayError(502, "Irodori-TTS가 결과 없이 연결을 닫았습니다.");
}

export class IrodoriClient {
  uploaded = null;

  constructor({ server, referenceWav }) {
    this.server = server.replace(/\/+$/, "");
    this.referenceWav = referenceWav;
  }

  async synthesize(text, seed) {
    try {
      const reference = await this.reference();
      const outputs = await this.generate(generationInputs(text, seed, reference));
      const url = audioUrlOf(outputs[0]);
      if (!url) throw new SayError(502, `Irodori-TTS가 음성을 돌려주지 않았습니다: ${outputs.at(-2)}`);
      const response = await request(url, {}, TRANSFER_TIMEOUT_MS);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      throw this.explain(error);
    }
  }

  async generate(inputs) {
    const endpoint = `${this.server}/gradio_api/call/_run_generation`;
    const started = await request(
      endpoint,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ data: inputs }) },
      TRANSFER_TIMEOUT_MS,
    );
    const { event_id: eventId } = await started.json();
    const stream = await request(`${endpoint}/${eventId}`, {}, GENERATION_TIMEOUT_MS);
    return readCompletion(stream.body);
  }

  async reference() {
    const info = await stat(this.referenceWav).catch(() => null);
    if (!info?.isFile()) throw new SayError(500, `참조 음성 파일이 없습니다: ${this.referenceWav}`);
    const version = `${info.size}:${info.mtimeMs}`;
    if (this.uploaded?.version !== version || !(await this.isStillUploaded(this.uploaded.path))) {
      this.uploaded = { version, path: await this.upload() };
    }
    return { path: this.uploaded.path, meta: { _type: "gradio.FileData" } };
  }

  async upload() {
    const form = new FormData();
    form.append("files", new Blob([await readFile(this.referenceWav)]), `reference${extname(this.referenceWav)}`);
    const response = await request(
      `${this.server}/gradio_api/upload`,
      { method: "POST", body: form },
      TRANSFER_TIMEOUT_MS,
    );
    const [path] = await response.json();
    return path;
  }

  async isStillUploaded(path) {
    const response = await fetch(`${this.server}/gradio_api/file=${encodeURI(path)}`, {
      signal: AbortSignal.timeout(TRANSFER_TIMEOUT_MS),
    });
    await response.body?.cancel();
    return response.ok;
  }

  explain(error) {
    if (error instanceof SayError) return error;
    if (error.name === "TimeoutError") return new SayError(504, `Irodori-TTS 응답 시간 초과 (${this.server})`);
    if (error instanceof TypeError && error.cause) {
      return new SayError(
        503,
        `Irodori-TTS 서버(${this.server})에 연결할 수 없습니다. tools/tts/README.md의 명령으로 서버를 켜세요. (${error.cause.code ?? error.cause.message})`,
      );
    }
    return new SayError(502, `Irodori-TTS 호출 실패: ${error.message}`);
  }
}
