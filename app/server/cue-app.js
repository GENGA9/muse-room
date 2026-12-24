import { randomUUID } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadHomeApps } from "./home-apps.js";
import { Inbox, parseAfterId, parseInboxRequest } from "./inbox.js";
import { parseSayRequest, SayService } from "./say.js";
import { parseVoiceRequest, VoiceTurn } from "./voice-turn.js";

const MAX_BODY_BYTES = 64 * 1024;
const INITIAL_CUE = { id: "initial", expression: "normal", motion: null, params: {}, holdSec: 0 };
const SILENT_SPEECH_NOTICE = "음성을 쓸 수 없어 글자 대사로 표시했습니다.";

export function createCueApp(environment, { isUnknownInboxHost, audioUrlFor, publishedAudio = (route) => route, speakWithTextWhenSilent = false, handleOther, tts }) {
  const CUE_FILE = environment.CUE_FILE
    ? resolve(environment.CUE_FILE)
    : fileURLToPath(new URL("../viewer-cue.json", import.meta.url));
  let lastGood = null;

  function decodeText(buffer) {
    const isUtf16 = buffer[0] === 0xff && buffer[1] === 0xfe;
    return new TextDecoder(isUtf16 ? "utf-16le" : "utf-8").decode(buffer);
  }

  function parseCueObject(text) {
    const value = JSON.parse(text);
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      throw new TypeError("cue must be a JSON object");
    }
    return value;
  }

  function readCue() {
    try {
      const text = JSON.stringify(parseCueObject(decodeText(readFileSync(CUE_FILE))));
      lastGood = { text, modifiedMs: statSync(CUE_FILE).mtimeMs };
    } catch (error) {
      if (error.code !== "ENOENT" && !(error instanceof SyntaxError) && !(error instanceof TypeError)) {
        console.error(`cue read failed: ${error.message}`);
      }
    }
    return lastGood;
  }

  function writeCue(cue) {
    const text = `${JSON.stringify(cue, null, 2)}\n`;
    const temporary = `${CUE_FILE}.tmp`;
    writeFileSync(temporary, text);
    try {
      renameSync(temporary, CUE_FILE);
    } catch {
      writeFileSync(CUE_FILE, text);
    }
  }

  function send(response, status, body) {
    response.statusCode = status;
    if (body === undefined) return response.end();
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    response.end(body);
  }

  function sendError(response, status, message) {
    send(response, status, JSON.stringify({ error: message }));
  }

  function readBody(request, response, onBody, limit = MAX_BODY_BYTES) {
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size <= limit) chunks.push(chunk);
      else chunks.length = 0;
    });
    request.on("end", () => {
      if (size > limit) return sendError(response, 413, "body too large");
      onBody(Buffer.concat(chunks));
    });
  }

  function receiveCue(response, body) {
    let cue;
    try {
      cue = parseCueObject(decodeText(body));
    } catch (error) {
      return sendError(response, 400, error.message);
    }
    if (typeof cue.id !== "string" || cue.id === "") cue = { id: randomUUID(), ...cue };
    try {
      writeCue(cue);
    } catch (error) {
      return sendError(response, 500, error.message);
    }
    send(response, 200, JSON.stringify({ ok: true, id: cue.id }));
  }

  async function receiveSay(response, body) {
    let spoken;
    try {
      spoken = parseSayRequest(body);
      const { id, audioRoute, durationSec, genSec } = await speech.say(spoken);
      console.log(`say ${id}: ${durationSec}s audio in ${genSec}s`);
      send(response, 200, JSON.stringify({ id, audioUrl: audioUrlFor(audioRoute), durationSec, genSec }));
    } catch (error) {
      console.error(`say failed: ${error.message}`);
      if (speakWithTextWhenSilent && spoken && error.status >= 500) return showSpokenText(response, spoken, error.message);
      sendError(response, error.status ?? 500, error.message);
    }
  }

  function showSpokenText(response, spoken, reason) {
    try {
      const { id, durationSec } = speech.show(spoken);
      send(response, 200, JSON.stringify({ id, audioUrl: null, voiced: false, durationSec, genSec: 0, notice: SILENT_SPEECH_NOTICE, reason }));
    } catch (error) {
      console.error(`say text failed: ${error.message}`);
      sendError(response, 500, "글자 대사를 표시하지 못했습니다.");
    }
  }

  function serveAudio(request, response, fileName) {
    const filePath = speech.audioPath(fileName);
    const stats = filePath && statSync(filePath, { throwIfNoEntry: false });
    if (!stats) return send(response, 404);
    response.setHeader("Content-Type", "audio/wav");
    response.setHeader("Content-Length", stats.size);
    if (request.method === "HEAD") return response.end();
    createReadStream(filePath)
      .on("error", () => response.destroy())
      .pipe(response);
  }

  function handleCue(request, response) {
    if (request.method === "OPTIONS") return send(response, 204);
    if (request.method === "POST") return readBody(request, response, (body) => receiveCue(response, body));
    if (request.method !== "GET") return send(response, 405);

    const cue = readCue();
    if (!cue) return send(response, 204);
    response.setHeader("X-Cue-Age-Ms", String(Math.max(0, Math.round(Date.now() - cue.modifiedMs))));
    send(response, 200, cue.text);
  }

  function handleSay(request, response) {
    if (request.method === "OPTIONS") return send(response, 204);
    if (request.method !== "POST") return send(response, 405);
    readBody(request, response, (body) => void receiveSay(response, body));
  }

  function handleAudio(request, response, fileName) {
    if (request.method === "OPTIONS") return send(response, 204);
    if (request.method !== "GET" && request.method !== "HEAD") return send(response, 405);
    serveAudio(request, response, fileName);
  }

  function receiveInbox(response, body) {
    try {
      const { id, at } = inbox.add(parseInboxRequest(body));
      send(response, 200, JSON.stringify({ ok: true, id, at }));
    } catch (error) {
      if (!error.status) console.error(`inbox write failed: ${error.message}`);
      sendError(response, error.status ?? 500, error.message);
    }
  }

  function sendInboxPage(response, searchParams, readPage) {
    try {
      send(response, 200, JSON.stringify(readPage(parseAfterId(searchParams.get("after")))));
    } catch (error) {
      sendError(response, error.status ?? 500, error.message);
    }
  }

  function handleInbox(request, response, searchParams) {
    if (isUnknownInboxHost(request)) return sendError(response, 403, "unknown host");
    if (request.method === "OPTIONS") return send(response, 204);
    if (request.method === "POST") return readBody(request, response, (body) => receiveInbox(response, body));
    if (request.method !== "GET") return send(response, 405);
    const isPeek = searchParams.get("peek") === "1";
    sendInboxPage(response, searchParams, (after) => (isPeek ? inbox.peekAfter(after) : inbox.fetchAfter(after)));
  }

  function handleInboxStatus(request, response, searchParams) {
    if (isUnknownInboxHost(request)) return sendError(response, 403, "unknown host");
    if (request.method === "OPTIONS") return send(response, 204);
    if (request.method !== "GET") return send(response, 405);
    sendInboxPage(response, searchParams, (after) => inbox.statusAfter(after));
  }

  function receiveVoice(response, body) {
    try {
      send(response, 200, JSON.stringify(voiceTurn.take(parseVoiceRequest(body))));
    } catch (error) {
      sendError(response, error.status ?? 500, error.message);
    }
  }

  function handleVoice(request, response) {
    if (request.method === "OPTIONS") return send(response, 204);
    if (request.method !== "POST") return send(response, 405);
    readBody(request, response, (body) => receiveVoice(response, body));
  }

  const speech = new SayService(environment, (cue) => writeCue(cue.audio ? { ...cue, audio: publishedAudio(cue.audio) } : cue), tts);
  const inbox = new Inbox(environment);
  const voiceTurn = new VoiceTurn();
  const apps = loadHomeApps(environment);

  function handle(request, response) {
    if (request.url.startsWith("/apps\\")) return sendError(response, 400, "invalid app path");
    const { pathname, searchParams } = new URL(request.url, "http://localhost");
    if (request.url.startsWith("/apps/")) {
      return void apps.handle(request, response, searchParams, { send, sendError, readBody, isUnknownHost: isUnknownInboxHost });
    }
    if (pathname.startsWith("/apps/")) return sendError(response, 400, "invalid app path");
    if (pathname === "/cue") return handleCue(request, response);
    if (pathname === "/say") return handleSay(request, response);
    if (pathname === "/voice") return handleVoice(request, response);
    if (pathname === "/inbox") return handleInbox(request, response, searchParams);
    if (pathname === "/inbox/status") return handleInboxStatus(request, response, searchParams);
    if (pathname.startsWith("/audio/")) return handleAudio(request, response, pathname.slice("/audio/".length));
    if (handleOther) return handleOther(request, response);
    send(response, 404);
  }

  mkdirSync(dirname(CUE_FILE), { recursive: true });
  if (!existsSync(CUE_FILE)) writeCue(INITIAL_CUE);

  return { handle, stop: () => apps.stop(), cueFile: CUE_FILE, inbox, speech };
}
