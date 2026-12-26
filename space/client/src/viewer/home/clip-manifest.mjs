const SUPPORTED_VERSION = 1;
const FILE_NAME = /^[\w-][\w.-]*\.(mp4|webm|png|jpg|webp)$/i;
const VOICE_FILE_NAME = /^[\w-][\w.-]*\.wav$/i;
const APP_ID = /^[a-z][a-z0-9-]{0,31}$/;
const EDGE_TOLERANCE = 1e-6;

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requirePositive(value, name) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) throw new Error(`${name} 값이 잘못됐습니다`);
  return value;
}

function requireFileName(value, name) {
  if (typeof value !== "string" || !FILE_NAME.test(value)) throw new Error(`${name} 파일 이름이 잘못됐습니다`);
  return value;
}

function parseRect(value, name) {
  if (!isRecord(value)) throw new Error(`${name} 항목이 잘못됐습니다`);
  const [x, y, w, h] = [value.x, value.y, value.w, value.h].map((part) => {
    if (typeof part !== "number" || !(part >= 0 && part <= 1)) throw new Error(`${name} 좌표가 0~1을 벗어났습니다`);
    return part;
  });
  if (w === 0 || h === 0 || x + w > 1 + EDGE_TOLERANCE || y + h > 1 + EDGE_TOLERANCE) {
    throw new Error(`${name} 영역이 영상 밖입니다`);
  }
  return { x, y, w, h };
}

function parseHitArea(value) {
  if (!isRecord(value) || typeof value.id !== "string" || value.id === "") throw new Error("hitAreas 항목이 잘못됐습니다");
  return { id: value.id, ...parseRect(value, `hitAreas ${value.id}`) };
}

function parseScenery(value) {
  if (!isRecord(value) || typeof value.id !== "string" || value.id === "") throw new Error("scenery 항목이 잘못됐습니다");
  const { id, label, opens, areas } = value;
  if (typeof label !== "string" || label === "") throw new Error(`scenery ${id} label 값이 잘못됐습니다`);
  if (typeof opens !== "string" || !APP_ID.test(opens)) throw new Error(`scenery ${id} opens 값이 잘못됐습니다`);
  if (!Array.isArray(areas) || areas.length === 0) throw new Error(`scenery ${id} areas가 비어 있습니다`);
  return { id, label, opens, areas: areas.map((area) => parseRect(area, `scenery ${id}`)) };
}

function parseSceneryList(value) {
  if (!Array.isArray(value)) throw new Error("scenery가 배열이 아닙니다");
  return value.map(parseScenery);
}

function parseCue(value, parts, name) {
  if (!isRecord(value) || !parts.includes(value.part)) throw new Error(`${name} part 값이 잘못됐습니다`);
  const { part, at, voice } = value;
  if (typeof at !== "number" || !Number.isFinite(at) || at < 0) throw new Error(`${name} at 값이 잘못됐습니다`);
  if (typeof voice !== "string" || !VOICE_FILE_NAME.test(voice)) throw new Error(`${name} voice 파일 이름이 잘못됐습니다`);
  return { part, at, voice };
}

function parseLines(value, parts, name) {
  if (!Array.isArray(value) || value.length === 0) throw new Error(`${name} lines가 비어 있거나 배열이 아닙니다`);
  return value.map((line) => {
    if (!isRecord(line) || typeof line.id !== "string" || line.id === "") throw new Error(`${name} lines id 값이 잘못됐습니다`);
    if (!Array.isArray(line.cues) || line.cues.length === 0) throw new Error(`${name} lines ${line.id} cues가 비어 있습니다`);
    return { id: line.id, cues: line.cues.map((cue) => parseCue(cue, parts, `${name} lines ${line.id}`)) };
  });
}

function parsePhone(value) {
  if (!isRecord(value) || !isRecord(value.files)) throw new Error("phone 항목이 잘못됐습니다");
  const files = Object.entries(value.files).map(([wide, cut]) => [requireFileName(wide, "phone files"), requireFileName(cut, `phone files ${wide}`)]);
  return { area: parseRect(value.area, "phone area"), files: new Map(files) };
}

function parseClip(name, value) {
  if (!isRecord(value) || typeof value.loop !== "boolean") throw new Error(`clips ${name} 항목이 잘못됐습니다`);
  const { file, loop, variants = [], enter, exit, from, rest, lines } = value;
  if (!Array.isArray(variants)) throw new Error(`clips ${name} variants가 배열이 아닙니다`);
  if (from !== undefined && typeof from !== "string") throw new Error(`clips ${name} from 값이 잘못됐습니다`);
  if (rest !== undefined && typeof rest !== "boolean") throw new Error(`clips ${name} rest 값이 잘못됐습니다`);
  return {
    file: requireFileName(file, `clips ${name}`),
    loop,
    variants: variants.map((variant) => requireFileName(variant, `clips ${name} variants`)),
    ...(enter !== undefined && { enter: requireFileName(enter, `clips ${name} enter`) }),
    ...(exit !== undefined && { exit: requireFileName(exit, `clips ${name} exit`) }),
    ...(from !== undefined && { from }),
    ...(rest && { rest }),
    ...(lines !== undefined && {
      lines: parseLines(lines, ["main", ...(enter === undefined ? [] : ["enter"]), ...(exit === undefined ? [] : ["exit"])], `clips ${name}`),
    }),
  };
}

export function parseManifest(value) {
  if (!isRecord(value)) throw new Error("manifest가 객체가 아닙니다");
  if (value.version !== SUPPORTED_VERSION) throw new Error(`지원하지 않는 manifest 버전입니다: ${String(value.version)}`);
  if (!Array.isArray(value.hitAreas)) throw new Error("hitAreas가 배열이 아닙니다");
  if (!isRecord(value.clips)) throw new Error("clips가 객체가 아닙니다");
  return {
    width: requirePositive(value.width, "width"),
    height: requirePositive(value.height, "height"),
    fps: requirePositive(value.fps, "fps"),
    poster: requireFileName(value.poster, "poster"),
    hitAreas: value.hitAreas.map(parseHitArea),
    ...(value.figure !== undefined && { figure: parseRect(value.figure, "figure") }),
    ...(value.scenery !== undefined && { scenery: parseSceneryList(value.scenery) }),
    ...(value.phone !== undefined && { phone: parsePhone(value.phone) }),
    clips: new Map(Object.entries(value.clips).map(([name, clip]) => [name, parseClip(name, clip)])),
  };
}
