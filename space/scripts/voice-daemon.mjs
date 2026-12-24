#!/usr/bin/env node
import { createServer } from "node:http";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { loadVoiceModules } from "./lib-paths.mjs";

const DEFAULT_PORT = 47134;
const MAX_BODY_BYTES = 16 * 1024;

function writeAtomic(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  try {
    writeFileSync(tempPath, content);
    renameSync(tempPath, filePath);
  } finally {
    rmSync(tempPath, { force: true });
  }
}

function readJsonBody(request) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    let total = 0;
    request.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        rejectBody(new Error("요청 본문이 너무 큽니다."));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      try {
        resolveBody(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (error) {
        rejectBody(error);
      }
    });
    request.on("error", rejectBody);
  });
}

const { values: options } = parseArgs({
  options: {
    home: { type: "string", default: join(homedir(), ".muse-room") },
    space: { type: "string", default: "" },
    port: { type: "string", default: String(DEFAULT_PORT) },
    decoder: { type: "string", default: "" },
    "worker-command": { type: "string", default: "" },
    "worker-args": { type: "string", default: "" },
  },
});

const homeDir = resolve(options.home);
const spaceDir = options.space ? resolve(options.space) : "";
const port = Number(options.port) || DEFAULT_PORT;
const statusFile = spaceDir ? join(spaceDir, "shared", "voice", "status.json") : "";
const { CpuVoiceEngine, DEFAULT_DECODER, launchPlan } = await loadVoiceModules();
const decoder = options.decoder || DEFAULT_DECODER;

function updateStatus(state, message = "") {
  if (!statusFile) return;
  const payload = JSON.stringify({ state, message, at: new Date().toISOString() });
  writeAtomic(statusFile, payload);
}

const planFactory = () => {
  if (options["worker-command"]) {
    const args = options["worker-args"] ? JSON.parse(options["worker-args"]) : [];
    return { command: options["worker-command"], args, environment: { ...process.env } };
  }
  return launchPlan({ home: homeDir, enabled: true, decoder, environment: process.env });
};

const engine = new CpuVoiceEngine({
  plan: planFactory,
  decoder,
  log: (line) => console.error(line),
});

updateStatus("starting", "음성 엔진을 준비하는 중입니다.");
engine.start();

const statusWatcher = setInterval(() => {
  const current = engine.status();
  if (current.state === "ready") updateStatus("ready", "");
  else if (current.state === "failed" || current.state === "missing" || current.state === "off") {
    updateStatus("error", current.reason ?? "음성 엔진을 시작하지 못했습니다.");
  }
}, 500);
statusWatcher.unref();

const server = createServer(async (request, response) => {
  const sendJson = (status, body) => {
    response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
    response.end(JSON.stringify(body));
  };

  try {
    if (request.method === "GET" && request.url === "/health") {
      const current = engine.status();
      if (current.state === "ready") updateStatus("ready", "");
      return sendJson(200, { ok: current.state === "ready", ...current });
    }
    if (request.method === "POST" && request.url === "/speak") {
      const body = await readJsonBody(request);
      const text = typeof body?.text === "string" ? body.text.trim() : "";
      const seed = Number.isInteger(body?.seed) ? body.seed : 1;
      if (!text) return sendJson(400, { error: "text가 필요합니다." });
      const started = performance.now();
      const audio = await engine.synthesize(text, seed);
      const sampleRate = engine.status().sampleRate || 24000;
      const durationSec = Math.max(0, (audio.length - 44) / (sampleRate * 2));
      updateStatus("ready", "");
      response.writeHead(200, {
        "Content-Type": "audio/wav",
        "X-Duration-Sec": String(Number(durationSec.toFixed(3))),
        "X-Gen-Sec": String(Number(((performance.now() - started) / 1000).toFixed(3))),
      });
      response.end(audio);
      return;
    }
    if (request.method === "POST" && request.url === "/stop") {
      sendJson(200, { ok: true });
      clearInterval(statusWatcher);
      await engine.stop();
      server.close(() => process.exit(0));
      return;
    }
    sendJson(404, { error: "not found" });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    sendJson(502, { error: message });
  }
});

const shutdown = async () => {
  clearInterval(statusWatcher);
  await engine.stop();
  server.close(() => process.exit(0));
};

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());

server.listen(port, "127.0.0.1", () => {
  console.log(JSON.stringify({ listening: true, port, pid: process.pid }));
});
