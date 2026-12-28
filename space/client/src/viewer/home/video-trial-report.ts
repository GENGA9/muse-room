// @ts-nocheck
import type { ShowRecord } from "./clip-player";
import { describeJoining, describeSource, describeStalls } from "./show-words";
import type { TrialResult } from "./video-trial";
import type { LineReading } from "./video-trial-line";
import type { FillReading, PlayReading } from "./video-trial-meter";
import { type GreetingReading, isStarved, judgeTrial, smoothnessOf, stoppedMsOf, type TrialId, TRIALS, type Verdict } from "./video-trial-verdict";

const LOW_SCREEN_RATE = 40;

export interface TrialDevice {
  system: string;
  width: number;
  height: number;
  density: number;
}

const inSeconds = (ms: number, digits = 1): string => `${(ms / 1000).toFixed(digits)}초`;
const orNone = (ms: number): string => (ms < 50 ? "없음" : inSeconds(ms));

export function describeSystem(userAgent: string): string {
  const system = /(?:iPhone )?OS (\d+(?:_\d+)*) like Mac/.exec(userAgent)?.[1].replaceAll("_", ".");
  const version = /Version\/([\d.]+)/.exec(userAgent)?.[1];
  if (system) return `iOS ${system}${version ? `(Safari ${version})` : ""}`;
  return /Android/.test(userAgent) ? "안드로이드" : "iOS가 아닌 기기";
}

export function readDevice(): TrialDevice {
  return { system: describeSystem(navigator.userAgent), width: window.innerWidth, height: window.innerHeight, density: window.devicePixelRatio };
}

function describeLine({ origin, readable, firstByteMs, ranged, megabitsPerSecond, packed }: LineReading, needed: number | null): string {
  const place = origin ? `${origin.own ? "방과 같은 곳" : "방과 다른 곳"}(${origin.scheme})` : "모름";
  return [
    `영상 서버 ${place}`,
    `첫 응답 ${firstByteMs === null ? "모름" : inSeconds(firstByteMs, 2)}`,
    `나눠 받기(Range) ${ranged === null ? "읽을 수 없음" : ranged ? "됨" : "안 됨"}`,
    `전송 속도 ${megabitsPerSecond === null ? (readable ? "너무 빨라 못 잼" : "읽을 수 없음") : `${megabitsPerSecond.toFixed(1)}Mbps`}`,
    ...(needed === null ? [] : [`이 영상에 필요한 평균 ${needed.toFixed(1)}Mbps`]),
    ...(packed ? [`압축 ${packed}`] : []),
  ].join(" · ");
}

function describeFill({ seconds, ms, covered, stoppedByDevice }: FillReading): string {
  const end = covered ? "다 참" : stoppedByDevice ? "기기가 받기를 멈춤" : "다 차지 않음";
  return `받아 두기 ${seconds.toFixed(1)}초어치를 ${inSeconds(ms)}에(${end})`;
}

function describeRun(id: TrialId, reading: PlayReading): string {
  const { mark, name } = TRIALS[id];
  const { refused, covered, drawn, dropped, expected, longestStillMs, clockStoppedMs, rate, leastAhead, starvedMs, chokedMs, screenRate, firstPictureMs } = reading;
  if (refused !== null) return `${mark}. ${name}: 재생 거부(${refused})`;
  const state = isStarved(reading) ? "데이터 모자람" : { rough: "끊김", smooth: "매끄러움", vague: "애매함" }[smoothnessOf(reading)];
  return [
    `${mark}. ${name}: ${state}`,
    `그림 ${drawn}/${expected}장(버림 ${dropped ?? "모름"})`,
    `가장 긴 멈춤 ${longestStillMs === null ? "안 잼" : inSeconds(longestStillMs, 2)}`,
    `시계 멈춤 ${orNone(clockStoppedMs)}`,
    `속도 ${rate.toFixed(2)}배`,
    `첫 화면 ${firstPictureMs === null ? "없음" : inSeconds(firstPictureMs, 2)}`,
    `버퍼 최저 ${leastAhead.toFixed(1)}초`,
    ...(starvedMs + chokedMs === 0 ? [] : [`모자라 멈춤 ${orNone(starvedMs)}·있는데 멈춤 ${orNone(chokedMs)}`]),
    `화면 갱신 ${screenRate === null ? "모름" : `초당 ${Math.round(screenRate)}번`}`,
    ...(covered ? [] : ["시작 전에 다 받은 것을 확인 못 함"]),
  ].join(" · ");
}

function describeShow(show: ShowRecord): string {
  const { drawn, dropped, longestStillMs, clockStoppedMs, longestBlockMs, connected, supply, held } = show;
  return [
    `그림 ${drawn}장(버림 ${dropped ?? "모름"})`,
    `가장 긴 멈춤 ${inSeconds(longestStillMs, 2)}`,
    `시계 멈춤 ${orNone(clockStoppedMs)}`,
    `처리 막힘 ${orNone(longestBlockMs)}`,
    `연결 영상 ${connected}개`,
    ...(held === undefined ? [] : [describeSource(held)]),
    ...describeJoining(show),
    ...(supply ? [supply.cut ? "휴대폰용" : "원본", `모자라 멈춤 ${orNone(supply.starved.ms)}`, `있는데 멈춤 ${orNone(supply.choked.ms)}`] : []),
  ].join(" · ");
}

function describeGreeting(name: string, greeting: GreetingReading | null, problem: string | null): string[] {
  if (problem) return [`${name}: 재지 못함(${problem})`];
  if (!greeting) return [`${name}: 재지 못함`];
  const { waitedMs, share, show } = greeting;
  if (!show || show.firstPictureMs === null) return [`${name}: ${inSeconds(waitedMs)} 안에 시작하지 않음(영상 ${share === null ? "받은 양 모름" : `${Math.floor(share * 100)}% 받음`})`];
  return [`${name}: ${inSeconds(waitedMs)} 뒤 시작 · ${describeShow(show)}`, ...describeStalls(show).map((stall) => `- ${stall}`)];
}

const ENDINGS: Readonly<Record<TrialResult["endedBy"], string | null>> = { finish: null, user: "그만두기를 눌러 도중에 끝남", interruption: "도중에 끝남" };

export function verdictOf(result: TrialResult, seen: ReadonlySet<TrialId>): Verdict {
  return judgeTrial({ ...result, seen });
}

export interface AddressTally {
  id: TrialId;
  times: number;
  drawn: number;
  expected: number;
  longestStillMs: number;
  stoppedMs: number;
}

function tallyOf({ runs }: TrialResult, id: TrialId): AddressTally | null {
  const readings = runs.filter((run) => run.id === id && run.reading.refused === null).map(({ reading }) => reading);
  if (readings.length === 0) return null;
  const sum = (count: (reading: PlayReading) => number) => readings.reduce((total, reading) => total + count(reading), 0);
  return {
    id,
    times: readings.length,
    drawn: sum(({ drawn }) => drawn),
    expected: sum(({ expected }) => expected),
    longestStillMs: Math.max(...readings.map(({ longestStillMs }) => longestStillMs ?? 0)),
    stoppedMs: sum(({ clockStoppedMs, starvedMs, chokedMs }) => Math.max(clockStoppedMs, starvedMs + chokedMs)),
  };
}

export function compareAddresses(result: TrialResult): readonly [AddressTally, AddressTally] | null {
  const [direct, held] = [tallyOf(result, "alone"), tallyOf(result, "held")];
  return direct && held && [direct, held];
}

export const GREETING_WAYS = ["한 영상으로 이어", "옛 방식(부분마다)"] as const;

function measureGreeting({ show, fps }: GreetingReading): string[] | null {
  if (!show || show.firstPictureMs === null) return null;
  const seconds = Math.max(0, (show.elapsedMs ?? 0) - show.firstPictureMs) / 1000;
  const stopped = stoppedMsOf(show);
  return [`${show.drawn}/${Math.round(seconds * fps)}장`, orNone(stopped), inSeconds(show.longestStillMs, 2)];
}

export function compareGreetings({ greeting, pieced }: Pick<TrialResult, "greeting" | "pieced">): string[][] | null {
  const [joined, parted] = [greeting && measureGreeting(greeting), pieced ? measureGreeting(pieced) : null];
  if (!joined || !parted) return null;
  return ["그린 그림", "멈춘 시간", "가장 긴 멈춤"].map((name, index) => [name, joined[index], parted[index]]);
}

function describeWays(result: TrialResult): string[] {
  const rows = compareGreetings(result);
  if (!rows) return [];
  return [`인사 방식 비교: ${GREETING_WAYS.map((way, side) => `${way} ${rows.map((row) => `${row[0]} ${row[side + 1]}`).join("·")}`).join(" / ")}`];
}

export const ADDRESS_NAMES: Readonly<Partial<Record<TrialId, string>>> = { alone: "주소로 바로", held: "통째로 받아" };

export const ADDRESS_ROWS: readonly (readonly [string, (tally: AddressTally) => string])[] = [
  ["그린 그림", ({ drawn, expected }) => `${drawn}/${expected}장`],
  ["멈춘 시간", ({ stoppedMs }) => orNone(stoppedMs)],
  ["가장 긴 멈춤", ({ longestStillMs }) => inSeconds(longestStillMs, 2)],
  ["잰 횟수", ({ times }) => `${times}번`],
];

function describeAddresses(result: TrialResult): string[] {
  const pair = compareAddresses(result);
  if (!pair) return [];
  const sides = pair.map((tally) => `${ADDRESS_NAMES[tally.id]}(${TRIALS[tally.id].mark}) ${ADDRESS_ROWS.map(([name, read]) => `${name} ${read(tally)}`).join("·")}`);
  return [`같은 영상 비교: ${sides.join(" / ")}`];
}

function describeRoomWay({ greeting, runs }: TrialResult): string[] {
  if (runs.length === 0) return [];
  const compared = "아래에서 '아'만 통째로 받아 재생한 것이고, 나머지는 주소로 바로 재생한 비교용입니다.";
  const held = greeting?.show?.held;
  if (held === undefined) return [`참고: ${compared}`];
  return [`참고: 방의 인사는 ${held ? "'아'처럼 통째로 받은 영상으로" : "주소로 바로"} 재생했습니다. ${compared}`];
}

export function describeTrial(result: TrialResult, seen: ReadonlySet<TrialId>, device: TrialDevice, before: string | null): string {
  const { greeting, greetingProblem, pieced, line, fill, neededMegabits, runs, skipped, endedBy, reason, ms } = result;
  const ending = [ENDINGS[endedBy], reason].filter((part) => part !== null).join(" - ");
  const screens = runs.flatMap(({ reading: { screenRate } }) => screenRate ?? []);
  const lowScreen = screens.length > 0 && Math.max(...screens) < LOW_SCREEN_RATE;
  return [
    "영상 시험 결과",
    `판정: ${verdictOf(result, seen).text}`,
    ...(ending ? [`중단: ${ending}`] : []),
    `기기 ${device.system} · 화면 ${device.width}x${device.height}(${device.density}배) · 걸린 시간 ${inSeconds(ms)}`,
    ...(line ? [describeLine(line, neededMegabits)] : []),
    ...(fill ? [describeFill(fill)] : []),
    ...describeGreeting("실제 인사", greeting, greetingProblem),
    ...(pieced ? describeGreeting("옛 방식 인사(비교용)", pieced, null) : []),
    ...describeWays(result),
    ...describeRoomWay(result),
    ...describeAddresses(result),
    ...runs.map(({ id, reading }) => describeRun(id, reading)),
    `눈으로 끊겨 보인 조건: ${seen.size === 0 ? "표시 안 함" : [...seen].map((id) => TRIALS[id].mark).join(", ")}`,
    ...(lowScreen ? ["화면 갱신이 초당 30번쯤으로 묶여 있음(저전력 모드일 때 이렇게 됨)"] : []),
    ...skipped.map((line) => `참고: ${line}`),
    ...(before === null ? [] : [`시험 전 상태: ${before}`]),
  ].join("\n");
}
