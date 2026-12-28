// @ts-nocheck
import type { ShowRecord } from "./clip-player";
import type { LineReading } from "./video-trial-line";
import type { FillReading, PlayReading } from "./video-trial-meter";

export const TRIALS = {
  alone: { mark: "가", name: "휴대폰용 영상만(주소로 바로, 비교용)" },
  blurred: { mark: "나", name: "가 + 대사창(흐림 켬)" },
  clear: { mark: "다", name: "가 + 대사창(흐림 끔)" },
  together: { mark: "라", name: "가 + 대기 영상 동시 재생" },
  whole: { mark: "마", name: "원본 영상만" },
  voiced: { mark: "바", name: "가 + 음성" },
  unmeasured: { mark: "사", name: "가에서 화면 세기 끔" },
  held: { mark: "아", name: "가를 통째로 받아 재생" },
} as const;

export type TrialId = keyof typeof TRIALS;

export interface TrialRun {
  id: TrialId;
  reading: PlayReading;
}

export interface GreetingReading {
  waitedMs: number;
  share: number | null;
  show: ShowRecord | null;
  fps: number;
}

export interface TrialFacts {
  greeting: GreetingReading | null;
  pieced?: GreetingReading | null;
  line: LineReading | null;
  fill: FillReading | null;
  neededMegabits: number | null;
  runs: readonly TrialRun[];
  seen: ReadonlySet<TrialId>;
}

export type Cause = "refused" | "line" | "intake" | "supply" | "device" | "address" | "measuring" | "blur" | "panel" | "together" | "size" | "voice" | "parts" | "start" | "unknown";

export interface Verdict {
  cause: Cause;
  text: string;
}

const ROUGH_LOSS = 0.12;
const SMOOTH_LOSS = 0.06;
const ROUGH_STILL_MS = 400;
const SMOOTH_STILL_MS = 250;
const ROUGH_RATE = 0.9;
const SMOOTH_RATE = 0.95;
const STARVED_MS = 150;
const ROUGH_CLOCK_SHARE = 0.08;
const ENOUGH_SPEED = 1.2;
const AMPLE_SPEED = 1.5;
const RUNS_TO_NAME = 2;

type Smoothness = "rough" | "smooth" | "vague";

export const lossOf = ({ drawn, expected }: PlayReading): number => (expected === 0 ? 0 : Math.max(0, 1 - drawn / expected));

const droppedShareOf = ({ drawn, dropped }: PlayReading): number | null => (dropped === null || drawn + dropped === 0 ? null : dropped / (drawn + dropped));

export const isStarved = ({ starvedMs, chokedMs }: PlayReading): boolean => starvedMs >= STARVED_MS && starvedMs >= chokedMs;

export function smoothnessOf(reading: PlayReading): Smoothness {
  if (reading.refused !== null) return "vague";
  const loss = lossOf(reading);
  const still = reading.longestStillMs ?? 0;
  if (loss >= ROUGH_LOSS || still >= ROUGH_STILL_MS || reading.rate <= ROUGH_RATE) return "rough";
  return loss <= SMOOTH_LOSS && still < SMOOTH_STILL_MS && reading.rate >= SMOOTH_RATE ? "smooth" : "vague";
}

function agreed(judged: Smoothness[]): Smoothness | null {
  if (judged.length === 0) return null;
  return judged.every((each) => each === judged[0]) ? judged[0] : "vague";
}

interface Finding {
  smoothness: Smoothness | null;
  repeated: boolean;
}

function findingOf({ runs, seen }: TrialFacts, id: TrialId): Finding {
  const fair = runs.filter((run) => run.id === id && run.reading.covered && run.reading.refused === null && !isStarved(run.reading));
  if (seen.has(id) && fair.length > 0) return { smoothness: "rough", repeated: true };
  return { smoothness: agreed(fair.map(({ reading }) => smoothnessOf(reading))), repeated: fair.length >= RUNS_TO_NAME };
}

const isRough = ({ smoothness, repeated }: Finding): boolean => smoothness === "rough" && repeated;
const isSmooth = ({ smoothness }: Finding): boolean => smoothness === "smooth";

export const stoppedMsOf = ({ clockStoppedMs, supply }: ShowRecord): number => Math.max(clockStoppedMs, (supply?.starved.ms ?? 0) + (supply?.choked.ms ?? 0));

export function isGreetingRough({ show, fps }: GreetingReading): boolean {
  if (!show || show.firstPictureMs === null) return false;
  const shownMs = (show.elapsedMs ?? 0) - show.firstPictureMs;
  if (shownMs <= 0) return false;
  const loss = 1 - show.drawn / ((shownMs / 1000) * fps);
  return show.longestStillMs >= ROUGH_STILL_MS || stoppedMsOf(show) / shownMs >= ROUGH_CLOCK_SHARE || loss >= ROUGH_LOSS;
}

const neverStarted = ({ show, share }: GreetingReading): boolean => (show === null || show.firstPictureMs === null) && share !== null && share < 1;

function serverSpeedOf({ line, neededMegabits }: TrialFacts): "slow" | "ample" | "unclear" {
  if (!line?.readable || line.bytes === 0) return "unclear";
  if (line.megabitsPerSecond === null) return "ample";
  if (neededMegabits === null) return "unclear";
  if (line.megabitsPerSecond < neededMegabits * ENOUGH_SPEED) return "slow";
  return line.megabitsPerSecond >= neededMegabits * AMPLE_SPEED ? "ample" : "unclear";
}

function ranDry({ greeting, runs }: TrialFacts): boolean {
  if (greeting && neverStarted(greeting)) return true;
  const supply = greeting?.show?.supply;
  if (greeting && isGreetingRough(greeting) && supply && supply.starved.ms >= STARVED_MS && supply.starved.ms > supply.choked.ms) return true;
  return runs.some(({ id, reading }) => id !== "whole" && id !== "held" && isStarved(reading));
}

const filledSlowly = ({ fill }: TrialFacts): boolean => fill !== null && !fill.stoppedByDevice && fill.seconds < (fill.ms / 1000) * ENOUGH_SPEED;

function dataCauseOf(facts: TrialFacts): "line" | "intake" | "supply" | null {
  const speed = serverSpeedOf(facts);
  if (speed === "slow") return "line";
  if (speed === "ample") return ranDry(facts) ? "intake" : null;
  return ranDry(facts) || filledSlowly(facts) ? "supply" : null;
}

function blamesMeasuring({ runs }: TrialFacts, unmeasured: Finding): boolean {
  if (!isSmooth(unmeasured) || !unmeasured.repeated) return false;
  const shares = (id: TrialId) => runs.filter((run) => run.id === id && run.reading.covered).map(({ reading }) => droppedShareOf(reading));
  return shares("alone").every((share) => share !== null && share >= ROUGH_LOSS) && shares("unmeasured").every((share) => share !== null && share <= SMOOTH_LOSS);
}

const NAMED: Readonly<Record<Exclude<Cause, "unknown">, string>> = {
  refused: "기기가 영상 재생을 거부했습니다. 저전력 모드이거나 자동 재생이 막힌 상태일 수 있습니다.",
  line: "영상 데이터가 제때 오지 않습니다. 영상 서버에서 오는 속도가 이 영상에 모자랍니다.",
  intake: "영상 서버 속도는 충분한데 영상이 제때 쌓이지 않았습니다. 기기가 영상을 받아 두는 방식이나 그 순간의 속도 변화가 의심됩니다.",
  supply: "영상 데이터가 제때 쌓이지 않았습니다. 서버가 느린지 기기가 덜 받는지는 속도를 확실히 재지 못해 가리지 못했습니다.",
  device: "영상 하나만 틀어도 끊기고, 통째로 받아 재생해도 끊깁니다. 영상 주소를 읽는 방식은 원인이 아니고, 기기가 영상을 풀거나 그리는 부담입니다.",
  address: "주소로 바로 재생할 때만 끊기고, 같은 영상을 통째로 받아 재생하면 매끄럽습니다. 영상 주소를 읽는 방식이 원인입니다.",
  measuring: "그린 화면을 세는 우리 측정이 영상을 끊고 있습니다.",
  blur: "대사창의 흐림 효과가 영상을 끊습니다. 흐림을 끄면 매끄럽습니다.",
  panel: "대사창이 겹치면 끊깁니다. 흐림을 꺼도 같으니 흐림 때문은 아닙니다.",
  together: "대기 영상이 함께 재생되면 끊깁니다.",
  size: "원본 크기에서만 끊깁니다. 휴대폰용 영상은 매끄럽습니다.",
  voice: "음성이 함께 나오면 끊깁니다.",
  parts: "한 영상으로 이어 재생하면 매끄럽고, 부분마다 다른 영상으로 바꿔 재생하면 끊깁니다. 영상을 바꿔 끼우는 과정이 원인입니다.",
  start: "따로 틀면 모두 매끄럽고 실제 인사만 끊겼습니다. 인사를 시작하거나 다음 영상으로 넘어가는 과정이 의심됩니다.",
};

const START_IN_ONE = "따로 틀면 모두 매끄럽고 실제 인사만 끊겼습니다. 이번 인사는 한 영상으로 이어 재생했으니 영상을 바꿔 끼우는 과정은 원인이 아닙니다. 아래 멈춤 기록에서 그때 한 일을 봐 주세요.";
const DEVICE_WITHOUT_HELD = "영상 하나만 틀어도 끊깁니다. 데이터는 있었습니다. 통째로 받아 재생한 결과를 얻지 못했거나 애매해서, 기기의 부담인지 영상 주소를 읽는 방식인지는 가리지 못했습니다.";
const ADDRESS_OF_APP = "주소로 바로 재생할 때만 끊기고, 같은 영상을 통째로 받아 재생하면 매끄럽습니다. 앱 전용 주소 읽기가 원인입니다.";

const ROOM_HOLDS = "방에서는 영상을 통째로 받아 재생하고, 주소로 바로 재생은 비교용입니다. 이번 실제 인사는 끊기지 않았습니다.";
const HELD_BUT_ROUGH = "주소로 바로 재생하면 끊기지만, 통째로 받아 재생한 실제 인사도 끊겼습니다. 영상 주소를 읽는 방식만으로는 설명되지 않습니다. 아래 멈춤 기록에서 그때 한 일을 봐 주세요.";

const SHORT: Readonly<Partial<Record<Cause, string>>> = {
  line: "서버 속도가 모자람",
  intake: "기기가 덜 받아 둠",
  supply: "데이터가 늦게 쌓임",
  device: "영상 하나만으로도 끊김",
  address: "영상 주소 읽기",
  measuring: "우리 측정",
  blur: "대사창 흐림",
  panel: "대사창",
  together: "동시 재생",
  size: "원본 크기",
  voice: "음성",
};

const unknown = (reason: string): Verdict => ({ cause: "unknown", text: `모르겠음. ${reason}` });

const greetedFromFile = ({ greeting }: TrialFacts): boolean => greeting?.show?.held === true && greeting.show.firstPictureMs !== null;

function textOf(cause: Exclude<Cause, "unknown">, facts: TrialFacts, held: Finding): string {
  if (cause === "device" && !isRough(held)) return DEVICE_WITHOUT_HELD;
  if (cause !== "address") return NAMED[cause];
  const { origin } = facts.line ?? {};
  const usesAppAddress = origin !== undefined && !/^https?$/.test(origin.scheme);
  const reason = usesAppAddress ? ADDRESS_OF_APP : NAMED.address;
  return greetedFromFile(facts) ? `${reason} ${ROOM_HOLDS}` : reason;
}

function causeOfRoughAlone(facts: TrialFacts, { held, unmeasured }: Record<TrialId, Finding>): Cause {
  if (blamesMeasuring(facts, unmeasured)) return "measuring";
  return isSmooth(held) && (held.repeated || facts.seen.has("alone")) ? "address" : "device";
}

export function judgeTrial(facts: TrialFacts): Verdict {
  const { greeting, pieced, runs, seen } = facts;
  if (runs.length > 0 && runs.every(({ reading }) => reading.refused !== null)) return { cause: "refused", text: NAMED.refused };
  const found = Object.fromEntries((Object.keys(TRIALS) as TrialId[]).map((id) => [id, findingOf(facts, id)])) as Record<TrialId, Finding>;
  const { alone } = found;
  const dataCause = dataCauseOf(facts);
  const causes: Cause[] = dataCause ? [dataCause] : [];
  if (isRough(alone)) causes.push(causeOfRoughAlone(facts, found));
  if (isSmooth(alone)) {
    if (isRough(found.blurred) && isSmooth(found.clear) && (found.clear.repeated || seen.has("blurred"))) causes.push("blur");
    if (isRough(found.blurred) && isRough(found.clear)) causes.push("panel");
    if (isRough(found.together)) causes.push("together");
    if (isRough(found.whole)) causes.push("size");
    if (isRough(found.voiced)) causes.push("voice");
  }
  if (causes.length === 1) {
    const [cause] = causes as [Exclude<Cause, "unknown">];
    if (cause === "address" && greetedFromFile(facts) && isGreetingRough(greeting!)) return { cause: "start", text: HELD_BUT_ROUGH };
    return { cause, text: textOf(cause, facts, found.held) };
  }
  if (causes.length > 1) return unknown(`한 가지로 좁혀지지 않았습니다(${causes.map((cause) => SHORT[cause]).join(", ")}).`);
  if (alone.smoothness === null) return unknown("데이터를 다 받은 상태로 비교하지 못했습니다.");
  if (!isSmooth(alone)) return unknown("같은 조건(가)을 두 번 잰 값이 서로 다르거나 애매합니다.");
  const everySmooth = Object.values(found).every(({ smoothness }) => smoothness === null || smoothness === "smooth");
  if (everySmooth && greeting && isGreetingRough(greeting)) return { cause: "start", text: greeting.show?.joined ? START_IN_ONE : NAMED.start };
  if (everySmooth && greeting?.show?.joined && pieced && isGreetingRough(pieced)) return { cause: "parts", text: NAMED.parts };
  if (everySmooth && seen.size === 0) return unknown("이번에는 끊김이 나타나지 않았습니다. 끊길 때 다시 눌러 주세요.");
  return unknown("조건마다 값이 흔들려 한 가지로 말할 수 없습니다.");
}
