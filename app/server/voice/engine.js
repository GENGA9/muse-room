import { spawn } from "node:child_process";
import { SayError } from "../irodori.js";
import { DEFAULT_DECODER, VOICE_NAME } from "./release.js";
import { pcmToWav } from "./wav.js";

const PROTOCOL = 4;
const LIMITS = Object.freeze({
  readyLimitMs: 300_000,
  requestLimitMs: 180_000,
  restartDelaysMs: [1_000, 5_000, 30_000],
  steadyMs: 600_000,
  stopGraceMs: 1_000,
  maxLineBytes: 1024 * 1024,
  maxAudioBytes: 12 * 1024 * 1024,
});
const KEPT_LOG_CHARACTERS = 300;
const NOT_READY = {
  off: "음성이 꺼져 있습니다.",
  missing: "음성이 설치되지 않았습니다.",
  loading: "음성을 읽는 중이라 아직 말할 수 없습니다.",
  failed: "음성 엔진이 실패했습니다.",
};

export class CpuVoiceEngine {
  state = "loading";
  reason = null;
  child = null;
  pending = null;
  queueTail = Promise.resolve();
  failures = 0;
  nextId = 0;
  stopped = false;

  constructor({ plan, decoder = DEFAULT_DECODER, limits = {}, log = console.log }) {
    this.plan = plan;
    this.decoder = decoder;
    this.limits = { ...LIMITS, ...limits };
    this.log = log;
  }

  start() {
    if (this.stopped || this.child) return;
    const plan = this.plan();
    if (!plan.command) return this.settle(plan.state, plan.reason);
    this.spawnWorker(plan);
  }

  status() {
    return {
      state: this.state,
      reason: this.reason,
      decoder: this.decoder,
      pid: this.child?.pid ?? null,
      loadSec: this.loadSec ?? null,
      sampleRate: this.sampleRate ?? null,
    };
  }

  settle(state, reason = null) {
    this.state = state;
    this.reason = reason;
  }

  spawnWorker({ command, args, environment }) {
    this.settle("loading");
    const child = spawn(command, args, { env: environment, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    this.child = child;
    this.startedMs = performance.now();
    this.problem = null;
    this.lastLogLine = "";
    let buffered = Buffer.alloc(0);
    child.stdout.on("data", (data) => {
      if (this.child !== child || this.problem) return;
      buffered = Buffer.concat([buffered, data]);
      for (let end = buffered.indexOf(10); end >= 0 && !this.problem; end = buffered.indexOf(10)) {
        const line = buffered.subarray(0, end);
        buffered = buffered.subarray(end + 1);
        if (line.length > this.limits.maxLineBytes) return this.abort("음성 엔진의 응답 한 줄이 너무 큽니다.");
        this.receive(line.toString("utf8").trim());
      }
      if (buffered.length > this.limits.maxLineBytes) this.abort("음성 엔진의 응답 한 줄이 너무 큽니다.");
    });
    child.stderr.on("data", (data) => {
      const lines = data.toString("utf8").split("\n").map((line) => line.trim()).filter(Boolean);
      for (const line of lines) this.log(`voice: ${line.slice(0, KEPT_LOG_CHARACTERS)}`);
      if (this.child === child && lines.length) this.lastLogLine = lines.at(-1).slice(0, KEPT_LOG_CHARACTERS);
    });
    child.stdin.on("error", () => {});
    child.on("error", (error) => this.ended(child, `음성 엔진을 실행하지 못했습니다 (${error.code ?? error.message}).`));
    child.on("close", (code, signal) => {
      const detail = this.lastLogLine ? `: ${this.lastLogLine}` : "";
      this.ended(child, `음성 엔진이 종료됐습니다 (${signal ?? `exit ${code}`})${detail}`);
    });
    this.readyTimer = setTimeout(() => this.abort("음성 엔진이 제한 시간 안에 준비되지 않았습니다."), this.limits.readyLimitMs);
  }

  abort(reason, status = 502) {
    if (!this.child) return;
    this.problem = reason;
    this.settle("loading", reason);
    this.finish(new SayError(status, reason));
    this.child.kill("SIGKILL");
  }

  ended(child, description) {
    if (this.child !== child) return;
    const reason = this.problem ?? description;
    this.child = null;
    clearTimeout(this.readyTimer);
    clearTimeout(this.steadyTimer);
    this.finish(new SayError(502, reason));
    if (this.stopped) return;
    this.log(`voice: ${reason}`);
    const delay = this.limits.restartDelaysMs[this.failures];
    if (delay === undefined) return this.settle("failed", reason);
    this.failures++;
    this.settle("loading", reason);
    this.restartTimer = setTimeout(() => this.start(), delay);
  }

  receive(line) {
    if (!line) return;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return this.abort("음성 엔진이 JSON이 아닌 줄을 보냈습니다.");
    }
    if (message?.type === "ready") return this.becomeReady(message);
    if (message?.type === "fatal") return this.abort(`음성 엔진이 시작하지 못했습니다: ${message.error?.message}`);
    const job = this.pending;
    if (!job) return;
    if (message?.type === "error" && (message.id === job.id || message.id === undefined)) {
      return this.finish(new SayError(502, `음성 생성 오류: ${message.error?.message}`));
    }
    if (message?.id !== job.id) return;
    if (message.type === "chunk") return this.collect(job, message);
    if (message.type === "end") return this.complete(job, message);
  }

  becomeReady(message) {
    const sampleRate = message.model?.sample_rate;
    if (message.protocol !== PROTOCOL || !Number.isInteger(sampleRate) || sampleRate <= 0) {
      return this.abort(`음성 엔진의 규격이 다릅니다 (protocol ${message.protocol}).`);
    }
    clearTimeout(this.readyTimer);
    this.sampleRate = sampleRate;
    this.loadSec = Number(((performance.now() - this.startedMs) / 1000).toFixed(2));
    this.steadyTimer = setTimeout(() => (this.failures = 0), this.limits.steadyMs);
    this.settle("ready");
    this.log(`voice: ready in ${this.loadSec}s`);
  }

  collect(job, { seq, pcm }) {
    if (seq !== job.chunks.length || typeof pcm !== "string") return this.abort("음성 조각의 순서가 맞지 않습니다.");
    const chunk = Buffer.from(pcm, "base64");
    job.bytes += chunk.length;
    if (job.bytes > this.limits.maxAudioBytes) return this.abort("만들어진 음성이 너무 큽니다.");
    job.chunks.push(chunk);
  }

  complete(job, { samples }) {
    if (job.bytes === 0 || job.bytes !== samples * 2) return this.abort("받은 음성의 길이가 맞지 않습니다.");
    this.failures = 0;
    this.finish(null, pcmToWav(Buffer.concat(job.chunks), this.sampleRate));
  }

  finish(error, wav) {
    const job = this.pending;
    if (!job) return;
    this.pending = null;
    clearTimeout(job.timer);
    if (error) job.reject(error);
    else job.resolve(wav);
  }

  unavailable() {
    const detail = this.state === "failed" || this.state === "loading" ? this.reason : null;
    return new SayError(503, detail ? `${NOT_READY[this.state]} (${detail})` : NOT_READY[this.state]);
  }

  synthesize(text, seed) {
    if (this.state !== "ready") return Promise.reject(this.unavailable());
    const result = this.queueTail.then(() => this.request(text, seed));
    this.queueTail = result.catch(() => {});
    return result;
  }

  request(text, seed) {
    if (this.state !== "ready") throw this.unavailable();
    const id = String(++this.nextId);
    const decoder = this.decoder === "original" ? {} : { codec_decoder: this.decoder };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.abort("음성 생성 시간이 초과됐습니다.", 504), this.limits.requestLimitMs);
      this.pending = { id, resolve, reject, timer, chunks: [], bytes: 0 };
      this.child.stdin.write(`${JSON.stringify({ type: "synthesize", id, text, voice: VOICE_NAME, seed, ...decoder })}\n`);
    });
  }

  async halt() {
    clearTimeout(this.restartTimer);
    clearTimeout(this.readyTimer);
    clearTimeout(this.steadyTimer);
    const child = this.child;
    this.child = null;
    this.finish(new SayError(503, "음성 엔진을 끄는 중입니다."));
    this.settle("off", "음성 엔진을 껐습니다.");
    if (!child || child.exitCode !== null || child.signalCode !== null || child.pid === undefined) return;
    const closed = new Promise((done) => child.once("close", done));
    const force = setTimeout(() => child.kill("SIGKILL"), this.limits.stopGraceMs);
    child.stdin.end();
    await closed;
    clearTimeout(force);
  }

  async reload() {
    await this.halt();
    this.failures = 0;
    this.start();
  }

  async stop() {
    this.stopped = true;
    await this.halt();
  }

  killNow() {
    this.child?.kill("SIGKILL");
  }
}
