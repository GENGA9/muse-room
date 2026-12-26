import { spawnSync } from "node:child_process";

export const LONGEST_SECONDS = { loop: 6, once: 10 };
export const SHORTEST_SECONDS = 0.5;
export const LONGEST_VIDEO_SIDE = 1920;
export const MOST_VIDEO_PIXELS = 1920 * 1088;
export const FASTEST_FPS = 30;
export const RATIO_TOLERANCE = 0.01;

const STEADY_CRF = 18;
const ENDING_SLACK_SECONDS = 0.05;
const CONVERT_LIMIT_MS = 20 * 60_000;
const PROBE_LIMIT_MS = 2 * 60_000;
const MOST_OUTPUT_BYTES = 32 * 1024 * 1024;
const BRIGHT_RANGE_TRANSFERS = new Set(["smpte2084", "arib-std-b67"]);
const UNKNOWN_COLOUR = new Set([undefined, "unknown", "reserved"]);
const HD_HEIGHT = 720;

export class ClipRejected extends Error {}

function run(command, args, timeout) {
  const { error, status, stdout, stderr } = spawnSync(command, args, { encoding: "utf8", timeout, maxBuffer: MOST_OUTPUT_BYTES, windowsHide: true });
  if (error?.code === "ENOENT") throw new ClipRejected(`${command}를 찾을 수 없습니다. 영상을 바꾸려면 ffmpeg와 ffprobe가 있어야 합니다. 설치하지 말고 사용자에게 알린 뒤 멈추세요.`);
  if (error?.code === "ETIMEDOUT") throw new ClipRejected(`${command}가 ${timeout / 1000}초 안에 끝나지 않았습니다. --seconds를 줄이세요.`);
  if (error) throw error;
  if (status !== 0) throw new ClipRejected(`${command}가 영상을 다루지 못했습니다(종료 코드 ${status}): ${stderr.trim().split("\n").slice(-6).join("\n")}`);
  return stdout;
}

export function requireTools({ ffmpeg = "ffmpeg", ffprobe = "ffprobe" } = {}) {
  run(ffprobe, ["-hide_banner", "-version"], PROBE_LIMIT_MS);
  if (!/\slibx264\s/.test(run(ffmpeg, ["-hide_banner", "-encoders"], PROBE_LIMIT_MS))) {
    throw new ClipRejected(`${ffmpeg}에 H.264 인코더(libx264)가 없습니다. 다른 형식으로 바꾸지 말고 사용자에게 알린 뒤 멈추세요.`);
  }
}

function rateOf(text) {
  const [top, bottom = "1"] = String(text ?? "").split("/");
  const rate = Number(top) / Number(bottom);
  return Number.isFinite(rate) && rate > 0 ? { text, rate } : null;
}

function turnOf(stream) {
  const turned = stream.side_data_list?.find(({ rotation }) => rotation !== undefined)?.rotation ?? stream.tags?.rotate ?? 0;
  return ((Number(turned) % 360) + 360) % 360;
}

export function readVideo(file, { ffprobe = "ffprobe", countFrames = false } = {}) {
  const args = ["-v", "error", ...(countFrames ? ["-count_frames"] : []), "-show_streams", "-show_format", "-of", "json", file];
  const { streams = [], format = {} } = JSON.parse(run(ffprobe, args, PROBE_LIMIT_MS));
  const video = streams.find((stream) => stream.codec_type === "video" && !stream.disposition?.attached_pic);
  if (!video) throw new ClipRejected("영상 파일에 화면이 없습니다. 만든 영상 파일이 맞는지 확인하세요.");
  return {
    width: video.width,
    height: video.height,
    squarePixels: [undefined, "1:1", "0:1", "N/A"].includes(video.sample_aspect_ratio),
    turn: turnOf(video),
    seconds: Number(video.duration ?? format.duration),
    fps: rateOf(video.avg_frame_rate) ?? rateOf(video.r_frame_rate),
    matrix: video.color_space,
    transfer: video.color_transfer,
    codec: video.codec_name,
    tag: video.codec_tag_string,
    pixels: video.pix_fmt,
    frames: countFrames ? Number(video.nb_read_frames) : null,
    hasSound: streams.some(({ codec_type }) => codec_type === "audio"),
  };
}

const even = (value) => Math.max(2, Math.round(value / 2) * 2);

export function fittedSize(picture, source) {
  const ratio = picture.width / picture.height;
  const widest = Math.min(
    picture.width,
    source.width,
    source.height * ratio,
    LONGEST_VIDEO_SIDE,
    LONGEST_VIDEO_SIDE * ratio,
    Math.sqrt(MOST_VIDEO_PIXELS * ratio),
  );
  const width = Math.max(2, Math.floor(widest / 2) * 2);
  return { width, height: even(width / ratio) };
}

export function checkSource(source, picture) {
  const problems = [];
  const ratio = source.width / source.height / (picture.width / picture.height);
  if (Math.abs(ratio - 1) > RATIO_TOLERANCE) {
    problems.push(`영상 ${source.width}x${source.height}의 가로세로 비율이 정지 그림 ${picture.width}x${picture.height}와 다릅니다. 늘이지 않습니다. 정지 그림과 같은 비율로 다시 만드세요.`);
  }
  if (source.turn !== 0) problems.push(`영상에 회전 표시(${source.turn}도)가 있습니다. 바로 선 영상을 쓰세요.`);
  if (!source.squarePixels) problems.push("영상의 화소가 정사각형이 아닙니다. 보통 화소 비율(1:1)의 영상을 쓰세요.");
  if (BRIGHT_RANGE_TRANSFERS.has(source.transfer)) problems.push("HDR 영상은 정지 그림과 색이 달라집니다. 보통(SDR) 영상을 쓰세요.");
  if (!source.fps) problems.push("영상의 초당 프레임 수를 읽을 수 없습니다.");
  if (!(source.seconds > 0)) problems.push("영상의 길이를 읽을 수 없습니다.");
  return problems;
}

export function chooseSpan({ start = 0, seconds, play }, source) {
  const longest = LONGEST_SECONDS[play];
  const left = source.seconds - start;
  if (!(start >= 0) || !(left >= SHORTEST_SECONDS)) {
    throw new ClipRejected(`--start ${start}초부터 쓸 영상이 남지 않습니다(영상 길이 ${source.seconds.toFixed(2)}초).`);
  }
  if (seconds === undefined && left > longest + ENDING_SLACK_SECONDS) {
    throw new ClipRejected(`쓸 구간이 ${left.toFixed(2)}초로 상한 ${longest}초보다 깁니다. 영상을 보고 --start와 --seconds로 구간을 정하세요.`);
  }
  const length = seconds ?? Math.min(left, longest);
  if (!(length >= SHORTEST_SECONDS && length <= longest)) {
    throw new ClipRejected(`--seconds는 ${SHORTEST_SECONDS}~${longest}초여야 합니다${play === "loop" ? "(반복 영상은 되감기가 붙어 두 배가 됩니다)" : ""}.`);
  }
  if (length > left + ENDING_SLACK_SECONDS) {
    throw new ClipRejected(`--start ${start}초부터 ${length}초를 자를 수 없습니다(영상 길이 ${source.seconds.toFixed(2)}초).`);
  }
  return { start, seconds: length };
}

function filterFor({ play, frames, size: { width, height }, source, rate }) {
  const matrix = UNKNOWN_COLOUR.has(source.matrix) ? (source.height >= HD_HEIGHT ? "bt709" : "smpte170m") : "auto";
  const upright = [
    `fps=${rate}`,
    `trim=end_frame=${frames}`,
    "setpts=PTS-STARTPTS",
    `scale=${width}:${height}:force_original_aspect_ratio=increase:flags=lanczos:in_color_matrix=${matrix}:out_color_matrix=bt709:out_range=tv`,
    `crop=${width}:${height}`,
    "setsar=1",
    "format=yuv420p",
    "setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709",
  ].join(",");
  if (play === "once") return `[0:v:0]${upright}[out]`;
  const backwards = "select=gt(n\\,0),reverse,select=gt(n\\,0),setpts=PTS-STARTPTS";
  return `[0:v:0]${upright},split[there][turning];[turning]${backwards}[back];[there][back]concat=n=2:v=1:a=0[out]`;
}

function assertPlayable(made, { size, frames }) {
  const wrong = [
    made.codec !== "h264" && `코덱 ${made.codec}`,
    made.tag !== "avc1" && `코덱 표시 ${made.tag}`,
    made.pixels !== "yuv420p" && `화소 형식 ${made.pixels}`,
    made.hasSound && "소리가 남음",
    (made.width !== size.width || made.height !== size.height) && `크기 ${made.width}x${made.height}`,
    made.frames !== frames && `프레임 ${made.frames}장(${frames}장이어야 함)`,
  ].filter(Boolean);
  if (wrong.length) throw new ClipRejected(`바꾼 영상이 맞지 않아 쓰지 않습니다: ${wrong.join(", ")}. --start나 --seconds를 조금 줄여 다시 해 보세요.`);
}

export function convertClip({ from, to, picture, play, start, seconds, ffmpeg = "ffmpeg", ffprobe = "ffprobe" }) {
  requireTools({ ffmpeg, ffprobe });
  const source = readVideo(from, { ffprobe });
  const problems = checkSource(source, picture);
  if (problems.length) throw new ClipRejected(problems.join("\n"));
  const span = chooseSpan({ start, seconds, play }, source);
  const { text: rate, rate: fps } = source.fps.rate > FASTEST_FPS ? { text: String(FASTEST_FPS), rate: FASTEST_FPS } : source.fps;
  const forward = Math.floor(span.seconds * fps + 0.001);
  const size = fittedSize(picture, source);
  const filter = filterFor({ play, frames: forward, size, source, rate });
  run(
    ffmpeg,
    [
      "-v", "error", "-nostdin", "-y",
      "-ss", String(span.start), "-i", from,
      "-filter_complex", filter, "-map", "[out]",
      "-an", "-sn", "-dn", "-map_metadata", "-1", "-map_chapters", "-1",
      "-c:v", "libx264", "-preset", "slow", "-crf", String(STEADY_CRF), "-profile:v", "high", "-bf", "0", "-g", String(Math.round(fps * 2)),
      "-tag:v", "avc1", "-movflags", "+faststart", "-f", "mp4", to,
    ],
    CONVERT_LIMIT_MS,
  );
  const frames = play === "loop" ? forward * 2 - 2 : forward;
  const made = readVideo(to, { ffprobe, countFrames: true });
  assertPlayable(made, { size, frames });
  return { ...size, fps: Math.round(fps * 1000) / 1000, frames, start: span.start, used: span.seconds, seconds: Math.round((frames / fps) * 1000) / 1000 };
}
