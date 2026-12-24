import { randomUUID } from "node:crypto";
import { authorization, callRoom } from "./client.js";

const RANGE_BYTES = 100;

function expect(condition, detail) {
  if (!condition) throw new Error(detail);
}

export async function runDoctor(target, password, print = console.log) {
  const auth = authorization(password);
  const call = (path, options = {}) => callRoom(target, path, { ...options, headers: { ...auth, ...options.headers } });
  const json = async (path, options) => {
    const response = await call(path, options);
    expect(response.status === 200, `${path} 응답 ${response.status}: ${response.body.toString("utf8").slice(0, 200)}`);
    return JSON.parse(response.body.toString("utf8"));
  };
  const post = (path, value) =>
    json(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(value) });

  const checks = [
    ["페이지 열기", async () => {
      const response = await call("/", { headers: { Accept: "text/html" } });
      expect(response.status === 200, `GET / 응답 ${response.status}`);
      expect(response.body.includes("<title>뮤즈 룸</title>"), "뮤즈 룸 페이지가 아닙니다.");
    }],
    ["영상 일부 요청(Range)", async () => {
      const scenes = await json("/home-scenes.json");
      const scene = scenes.find(({ manifest }) => manifest);
      expect(scene, "재생할 장면이 없습니다.");
      const [clip] = Object.values(scene.manifest.clips);
      const response = await call(`/home-clips/${scene.folder}/${clip.file}`, { headers: { Range: `bytes=0-${RANGE_BYTES - 1}` } });
      expect(response.status === 206, `Range 응답 ${response.status}`);
      expect(response.body.length === RANGE_BYTES, `Range 길이 ${response.body.length}`);
      return `${scene.folder}/${clip.file}, ${response.headers["content-range"]}`;
    }],
    ["cue 쓰고 읽기", async () => {
      const id = `doctor-${randomUUID()}`;
      await post("/cue", { id, holdSec: 1 });
      const cue = await json("/cue");
      expect(cue.id === id, "쓴 cue가 읽히지 않습니다.");
    }],
    ["앱 저장", async () => {
      const title = `점검 ${randomUUID().slice(0, 8)}`;
      const before = await json("/apps/today");
      const added = await post("/apps/today", { revision: before.revision, op: "add-schedule", title, date: new Date().toISOString().slice(0, 10) });
      const saved = added.data.manualSchedules.find((schedule) => schedule.title === title);
      expect(saved, "저장한 항목이 보이지 않습니다.");
      await post("/apps/today", { revision: added.revision, op: "delete-schedule", source: "manual", id: saved.id });
      return "시험 항목은 지웠습니다";
    }],
    ["암호 없는 외부 접속 차단", async () => {
      const response = await callRoom(target, "/cue", { headers: { "X-Forwarded-For": "203.0.113.1" } });
      expect([401, 403].includes(response.status), `외부로 보인 요청이 ${response.status}로 통과했습니다.`);
      return `응답 ${response.status}`;
    }],
  ];

  let failed = 0;
  for (const [name, check] of checks) {
    try {
      const note = await check();
      print(`[통과] ${name}${note ? ` (${note})` : ""}`);
    } catch (error) {
      failed++;
      print(`[실패] ${name}: ${error.message}`);
    }
  }
  print(failed ? `점검 실패 ${failed}건` : "점검을 모두 통과했습니다.");
  return failed === 0;
}
