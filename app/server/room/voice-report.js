import { readFileSync } from "node:fs";
import { authorization, callRoom } from "./client.js";

const CHECK_LIMIT_MS = 600_000;
const POLL_MS = 500;
const LABELS = { off: "꺼짐", missing: "미설치", loading: "읽는 중", ready: "준비됨", failed: "실패", external: "외부 음성 서버" };

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

export async function speechCall(target, password, method, path, timeoutMs) {
  const response = await callRoom(target, path, { method, headers: authorization(password), timeoutMs });
  const value = JSON.parse(response.body.toString("utf8"));
  if (response.status !== 200) throw new Error(value.error ?? `응답 ${response.status}`);
  return value;
}

export function voiceLine({ state, reason }) {
  return `음성: ${LABELS[state] ?? state}${reason ? ` — ${reason}` : ""}`;
}

function residentMegabytes(pid) {
  try {
    const kilobytes = readFileSync(`/proc/${pid}/status`, "utf8").match(/^VmRSS:\s+(\d+) kB$/m)?.[1];
    return kilobytes ? Math.round(Number(kilobytes) / 1024) : null;
  } catch {
    return null;
  }
}

export async function awaitVoice(target, password, waitMs) {
  const deadline = Date.now() + waitMs;
  let status = await speechCall(target, password, "GET", "/speech/status");
  while (status.state === "loading" && Date.now() < deadline) {
    await pause(POLL_MS);
    status = await speechCall(target, password, "GET", "/speech/status");
  }
  return status;
}

export async function reportVoice(target, password, { waitMs, print = console.log }) {
  try {
    const status = await awaitVoice(target, password, waitMs);
    if (status.state !== "ready") return print(`[안내] ${voiceLine(status)}`);
    const { durationSec, genSec } = await speechCall(target, password, "POST", "/speech/check", CHECK_LIMIT_MS);
    const memory = residentMegabytes(status.pid);
    const notes = [`첫 준비 ${status.loadSec}초`, ...(memory ? [`음성 프로세스 메모리 ${memory}MB`] : [])];
    print(`[통과] 음성 합성 점검: 소리 ${durationSec}초를 ${genSec}초에 만들었습니다 (${notes.join(", ")})`);
  } catch (error) {
    print(`[안내] 음성 점검 실패: ${error.message}`);
  }
}
