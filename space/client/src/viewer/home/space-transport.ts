// @ts-nocheck
import { DEFAULT_AUDIO_SETTINGS } from "../audio/settings";
import type { Cue } from "../cue/schema";
import { EXPRESSION_NAMES, type ExpressionName } from "../expressions";
import { DEFAULT_HOME_SCENE, HOME_SCENES, sceneFolder } from "../home-scenes.mjs";
import { MOTION_NAMES, type MotionName } from "../motions";
import { AppRequestError, type AppDataClient } from "./app-data";
import type { AttachedLine, AttachmentDesk, AttachmentInfo, PreparedAttachment } from "./chat-attachments";
import { parseManifest } from "./clip-manifest";
import type { SaveNoticeSource } from "./reply-notice";
import { browserPage, ReplyWatcher, restartWait, withinRequestLimit, type ReplyProgress, type ReplyWait } from "./reply-watch";
import type { ReplyActivity } from "./reply-activity";
import type { RoomLabels, RoomReplyNotice, RoomRoutines, RoomTransport, RoutineState } from "./room-transport";
import type { RoleplayArtFiles } from "../roleplay/art";
import type { SceneFiles } from "./drawing/scenes";
import { HOME_SCENE_KEY, requestedScene, type SceneCatalog, type SceneSource } from "./scene-choice";
import { EMOTION_FOLDER, EMOTION_KINDS } from "./emotion-sounds";
import { VOICE_FOLDER } from "./home-lines";
import type { MaidClip, MaidEntry, MaidList, MaidScene, MaidSource } from "./maid-set";
import { Presence } from "./presence";
import { frameMaid, frameScene } from "./space-framing";
import { createSpaceDrawing, type SpaceDrawingActions } from "./space-drawing";
import { createSpaceRoleplay, type SpaceRoleplayActions, type SceneVoiceResult } from "./space-roleplay";
import { currentDeviceKind, readUntilAnswered, SpaceSettingsSync, type DeviceKind, type SaveTrouble } from "./space-settings";
import { applyRemoteEntries, isRecord, readStored, revealRemoteStorage, useRemoteStorage } from "./storage";
import type { UsageState } from "./usage-week";
import { WELCOME_CLIP } from "./welcome";

export interface SpaceReplySegment {
  seq: number;
  text: string;
  display: string;
  expression: string;
  motion: string | null;
}

export interface SpaceTurn {
  id: number;
  userText: string;
  createdAt: string;
  dispatched: boolean;
  done: boolean;
  repliedAt: string | null;
  lastSegmentAt?: string | null;
  observedAt?: number;
  error: string | null;
  segments: SpaceReplySegment[];
  attachments?: AttachmentInfo[];
}

export interface SpaceActionApi extends Partial<SpaceRoleplayActions>, Partial<SpaceDrawingActions> {
  getRoutineState?(args: Record<string, never>): Promise<RoutineState>;
  requestRoutineRefresh?(args: Record<string, never>): Promise<RoutineState>;
  requestRoutineAdd?(args: { text: string }): Promise<RoutineState>;
  requestRoutineRemove?(args: { id: string }): Promise<RoutineState>;
  cancelRoutineRequest?(args: { requestId: number }): Promise<RoutineState>;
  getRoomState(args: Record<string, never>): Promise<{
    turns: SpaceTurn[];
    settings: Record<string, string>;
  }>;
  sendMessage(args: {
    text: string;
    attachments?: string[];
    clientMessageId?: string;
    force?: boolean;
  }): Promise<{
    turn: SpaceTurn;
    deduped: boolean;
  }>;
  uploadAttachment?(args: PreparedAttachment): Promise<{ attachment: AttachmentInfo }>;
  discardAttachment?(args: { id: string }): Promise<{ ok: boolean }>;
  readAttachment?(args: { id: string; size: "thumb" | "full" }): Promise<{ found: boolean; type: string; data: string }>;
  getTurn(args: { turnId: number }): Promise<{ turn: SpaceTurn | null }>;
  readVoice(args: { name: string }): Promise<{
    found: boolean;
    audio: string;
    status: string | null;
  }>;
  readPrerecordedVoice?(args: { name: string }): Promise<{ found: boolean; audio: string }>;
  prepareVoice(args: Record<string, never>): Promise<{ started: boolean }>;
  getUsage(args: { refresh?: boolean }): Promise<UsageState>;
  setSetting?(args: { key: string; value: string }): Promise<{ ok: boolean }>;
  listMaids?(args: Record<string, never>): Promise<MaidList>;
  readMaidPicture?(args: { id: string; revision: string; scene: MaidScene }): Promise<{
    found: boolean;
    type: string;
    data: string;
    problem: string | null;
  }>;
  readMaidClip?(args: { id: string; pictures: string; scene: string; revision: string }): Promise<{
    found: boolean;
    type: string;
    data: string;
    problem: string | null;
  }>;
}

type VoiceLoader = () => Promise<{ default: string }>;
export type LineVoiceFiles = Readonly<Record<string, string | VoiceLoader>>;

export interface SpaceTransportOptions {
  scenes?: SceneCatalog;
  sceneEntries?: readonly unknown[];
  loadScenes?: () => Promise<SceneCatalog>;
  lineVoice?: LineVoiceFiles;
  emotionVoice?: LineVoiceFiles;
  roleplayArt?: RoleplayArtFiles;
  drawingArt?: SceneFiles;
  homeSleepMinutes?: number;
  replyTimeoutMs?: number;
  replyWatchLimitMs?: number;
  pollIntervalMs?: number;
  latePollIntervalMs?: number;
  voicePollIntervalMs?: number;
  firstVoiceWaitMs?: number;
  nextVoiceWaitMs?: number;
  readingMsPerChar?: number;
  minTextHoldMs?: number;
  audioPlaybackPaddingMs?: number;
  settingsReadTimeoutMs?: number;
  settingsBadgeFallbackMs?: number;
  settingsDebounceMs?: number;
  settingsFrequentDebounceMs?: number;
  getDeviceKind?: () => DeviceKind;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  onVoiceEvent?: (event: {
    kind: "ready" | "failed" | "timeout" | "played";
    turnId: number;
    seq: number;
    audioUrl?: string;
  }) => void;
}

type VoiceResult = SceneVoiceResult;

interface TurnWatch {
  readonly turnId: number;
  readonly userText: string;
  readonly wait: ReplyWait;
  superseded: boolean;
  held: boolean;
  following: boolean;
  received: boolean;
  readonly queuedSeqs: Set<number>;
}

interface OutgoingMessage {
  readonly text: string;
  readonly attachments: readonly string[];
}

interface Resend {
  readonly messageId: string;
  sent: boolean;
}

interface Utterance {
  watch: TurnWatch;
  segment: SpaceReplySegment;
  at: number;
  voice: Promise<VoiceResult>;
  ready: VoiceResult | null;
}

interface SceneJob {
  run(): Promise<void>;
  skip(): void;
}

const DEFAULT_REPLY_TIMEOUT_MS = 60_000;
const DEFAULT_REPLY_WATCH_LIMIT_MS = 600_000;
const DEFAULT_POLL_INTERVAL_MS = 600;
const DEFAULT_LATE_POLL_INTERVAL_MS = 5_000;
const DEFAULT_VOICE_POLL_INTERVAL_MS = 400;
const DEFAULT_FIRST_VOICE_WAIT_MS = 25_000;
const DEFAULT_NEXT_VOICE_WAIT_MS = 20_000;
const AFTER_TIMEOUT_VOICE_WAIT_MS = 5_000;
const VOICE_REQUEST_RETRIES = 3;
const RECEIPT_CHECK_MS = 300;
const ROOM_HISTORY_CHECK_MS = 30_000;
const DEFAULT_READING_MS_PER_CHAR = 90;
const DEFAULT_MIN_TEXT_HOLD_MS = 1_500;
const DEFAULT_AUDIO_PADDING_MS = 150;
const MAX_AUDIO_WAIT_SEC = 60;
const MIN_AUDIO_WAIT_SEC = 0.25;
const DEFAULT_SETTINGS_READ_TIMEOUT_MS = 1_500;
const DEFAULT_SETTINGS_BADGE_FALLBACK_MS = 5_000;
const SPACE_VOICE_PREFIX = "space-voice://";
const SCENE_VOICE_PREFIX = "space-scene-voice:";
const PRERECORDED_VOICE_PREFIX = "space-prerecorded-voice:";
const PRERECORDED_VOICE_NAME = /^[0-9a-f]{64}\.wav$/;
const PRERECORDED_VOICE_TTL_MS = 5 * 60_000;
const PRERECORDED_VOICE_CACHE_BYTES = 16 * 1024 * 1024;
const NO_REPLY_YET = "60초 안에 뮤즈의 답이 도착하지 않았습니다.";
const REST_NOT_YET = "뮤즈의 뒷말이 아직 오지 않았습니다.";
const WORDLESS_RETRY = "(첨부)";
const ATTACHMENTS_LOST = "첨부가 저장되지 않았습니다. 파일을 다시 첨부해 보내 주세요.";

const SAVE_TROUBLE_TEXT: Readonly<Record<SaveTrouble, string>> = {
  failed: "저장하지 못했습니다. 연결을 확인하세요.",
  "too-long": "너무 길어 저장하지 못했습니다. 내용을 줄여 주세요.",
};

export const SPACE_LABELS: RoomLabels = {
  connection: { checking: "뮤즈 확인 중", online: "뮤즈 연결됨", offline: "뮤즈 연결 끊김" },
  lost: "뮤즈와 연결이 끊겼습니다.",
  restored: "뮤즈에 다시 연결됐습니다.",
  sendFailed: "보내지 못했습니다. 스페이스 연결을 확인하세요.",
  sendFailedShort: "전송 실패 · 연결 확인",
};

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createMessageId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `msg-${crypto.randomUUID()}`;
  }
  return `msg-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function normalizeExpression(value: string | null | undefined): ExpressionName {
  return EXPRESSION_NAMES.find((name) => name === value) ?? "normal";
}

function normalizeMotion(value: string | null | undefined): MotionName | null {
  if (!value) return null;
  return MOTION_NAMES.find((name) => name === value) ?? null;
}

export function decodeBase64Bytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

const BASE64_SLICE = 1 << 20;

async function decodeInSlices(base64: string, type: string): Promise<Blob> {
  const parts: BlobPart[] = [];
  for (let at = 0; at < base64.length; at += BASE64_SLICE) {
    if (at > 0) await defaultSleep(0);
    parts.push(decodeBase64Bytes(base64.slice(at, at + BASE64_SLICE)) as Uint8Array<ArrayBuffer>);
  }
  return new Blob(parts, { type });
}

export function wavDurationSeconds(bytes: Uint8Array): number {
  if (bytes.byteLength < 44) return 1.5;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riff = view.getUint32(0, false);
  const wave = view.getUint32(8, false);
  if (riff !== 0x52494646 || wave !== 0x57415645) return 1.5;
  const byteRate = view.getUint32(28, true);
  if (!byteRate) return 1.5;
  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
    const id = view.getUint32(offset, false);
    const size = view.getUint32(offset + 4, true);
    if (id === 0x64617461) {
      const actualSize = Math.min(size, bytes.byteLength - offset - 8);
      const seconds = actualSize / byteRate;
      if (Number.isFinite(seconds) && seconds > 0) {
        return Math.min(MAX_AUDIO_WAIT_SEC, Math.max(MIN_AUDIO_WAIT_SEC, seconds));
      }
      return 1.5;
    }
    offset += 8 + size + (size % 2);
  }
  return 1.5;
}

function parseVoiceStatusState(statusJson: string | null): string | null {
  if (!statusJson) return null;
  try {
    const parsed: unknown = JSON.parse(statusJson);
    if (isRecord(parsed) && typeof parsed.state === "string") return parsed.state;
  } catch {
  }
  return null;
}

interface SceneVoice {
  readonly name: string;
  readonly load: VoiceLoader;
}

class SceneVoices {
  private readonly voices = new Map<string, SceneVoice>();
  private readonly addresses = new Map<VoiceLoader, string>();

  addressOf(name: string, load: VoiceLoader): string {
    const known = this.addresses.get(load);
    if (known) return known;
    const address = `${SCENE_VOICE_PREFIX}${this.addresses.size}`;
    this.addresses.set(load, address);
    this.voices.set(address, { name, load });
    return address;
  }

  at(address: string | undefined): SceneVoice | undefined {
    return address === undefined ? undefined : this.voices.get(address);
  }
}

function sceneFiles({ files, voices }: Record<string, unknown>, sceneVoices: SceneVoices): Map<string, string> | undefined {
  if (!isRecord(files)) return undefined;
  const addresses = new Map(Object.entries(files).filter((pair): pair is [string, string] => typeof pair[1] === "string"));
  for (const [name, load] of Object.entries(isRecord(voices) ? voices : {})) {
    if (typeof load === "function") addresses.set(name, sceneVoices.addressOf(name, load as VoiceLoader));
    if (typeof load === "string" && isPrerecordedVoiceName(load)) addresses.set(name, `${PRERECORDED_VOICE_PREFIX}${load}`);
  }
  return addresses;
}

function greetsAloud(): boolean {
  const voice = readStored("muse.home.voice");
  const reactions = readStored("muse.home.reactions");
  const muted = isRecord(voice) && (voice.on === false || voice.volume === 0);
  return !muted && !(isRecord(reactions) && reactions.lineVoice === false);
}

function fetchGreetingVoices(catalog: SceneCatalog, prefetch: (address: string) => void): void {
  if (!greetsAloud() || !new Presence().isAway()) return;
  const query = new URLSearchParams(typeof location === "undefined" ? "" : location.search);
  const scene = catalog.get(requestedScene(query, readStored(HOME_SCENE_KEY))) ?? catalog.get(DEFAULT_HOME_SCENE.id);
  const lines = scene?.manifest.clips.get(WELCOME_CLIP)?.lines ?? [];
  for (const { voice } of lines.flatMap(({ cues }) => cues)) {
    const address = scene?.files?.get(voice);
    if (address) prefetch(address);
  }
}

function parseSceneEntries(entries: readonly unknown[], sceneVoices: SceneVoices): SceneCatalog {
  const catalog = new Map<string, SceneSource>();
  for (const entry of entries) {
    if (!isRecord(entry) || !HOME_SCENES.some(({ id }) => id === entry.id)) continue;
    const folder = sceneFolder(entry.folder, "");
    if (typeof entry.id !== "string" || !folder || !entry.manifest) continue;
    try {
      const manifest = parseManifest(entry.manifest);
      const files = sceneFiles(entry, sceneVoices);
      catalog.set(entry.id, { folder, manifest, ...(files && { files }) });
    } catch {
    }
  }
  return catalog;
}

function emotionIndexOf(files: LineVoiceFiles) {
  const names = Object.keys(files).sort();
  return { version: 1, sounds: Object.fromEntries(EMOTION_KINDS.map((kind) => [kind, names.filter((name) => name.startsWith(`${kind}-`))])) };
}

function turnReplyAt(turn: SpaceTurn): number {
  const baseAt = Date.parse(turn.createdAt) || 0;
  return turn.repliedAt ? Date.parse(turn.repliedAt) || baseAt : baseAt;
}

export function turnsToChatLines(turns: readonly SpaceTurn[]): AttachedLine[] {
  const lines: AttachedLine[] = [];
  for (const turn of turns) {
    const baseAt = Date.parse(turn.createdAt) || 0;
    lines.push({
      key: `user:${turn.id}`,
      role: "user",
      text: turn.userText,
      at: baseAt,
      ...(turn.segments.length > 0 ? { receipt: "read" as const } : {}),
      ...(turn.attachments?.length ? { attachments: turn.attachments } : {}),
    });
    const replyAt = turnReplyAt(turn);
    const sorted = [...turn.segments].sort((a, b) => a.seq - b.seq);
    for (const seg of sorted) {
      const text = seg.display.trim() || seg.text.trim();
      if (!text) continue;
      lines.push({
        key: `muse:space-${turn.id}-${seg.seq}:${text}`,
        role: "muse",
        text,
        at: replyAt + seg.seq,
      });
    }
  }
  return lines;
}

function decodeDataUrl(dataUrl: string): ArrayBuffer {
  return decodeBase64Bytes(dataUrl.slice(dataUrl.indexOf(",") + 1)).buffer as ArrayBuffer;
}

function isPrerecordedVoiceName(name: string): boolean {
  return name.length === 68 && PRERECORDED_VOICE_NAME.test(name);
}

function prerecordedVoices(api: SpaceActionApi, now: () => number) {
  const cached = new Map<string, { bytes: ArrayBuffer; expires: number }>();
  const pending = new Map<string, Promise<ArrayBuffer>>();
  let cachedBytes = 0;
  let disposed = false;

  const evict = (name: string, entry: { bytes: ArrayBuffer }) => {
    cachedBytes -= entry.bytes.byteLength;
    cached.delete(name);
  };

  const load = async (name: string): Promise<ArrayBuffer> => {
    if (!isPrerecordedVoiceName(name) || !api.readPrerecordedVoice || disposed) throw new Error(`음성 파일을 읽을 수 없습니다: ${name}`);
    for (const [key, entry] of cached) {
      if (entry.expires <= now()) evict(key, entry);
    }
    const entry = cached.get(name);
    if (entry) {
      cached.delete(name);
      cached.set(name, entry);
      return entry.bytes;
    }
    const waiting = pending.get(name);
    if (waiting) return waiting;

    const request = Promise.resolve().then(async () => {
      const { found, audio } = await api.readPrerecordedVoice!({ name });
      if (!found || !audio) throw new Error(`음성 파일을 찾을 수 없습니다: ${name}`);
      const bytes = decodeBase64Bytes(audio).buffer as ArrayBuffer;
      if (disposed) return bytes;
      for (const [key, old] of cached) {
        if (cachedBytes + bytes.byteLength <= PRERECORDED_VOICE_CACHE_BYTES) break;
        evict(key, old);
      }
      if (bytes.byteLength <= PRERECORDED_VOICE_CACHE_BYTES) {
        cached.set(name, { bytes, expires: now() + PRERECORDED_VOICE_TTL_MS });
        cachedBytes += bytes.byteLength;
      }
      return bytes;
    }).finally(() => pending.delete(name));
    pending.set(name, request);
    return request;
  };

  return {
    load,
    dispose() {
      disposed = true;
      pending.clear();
      cached.clear();
      cachedBytes = 0;
    },
  };
}

export function createMaidSource({ listMaids, readMaidPicture, readMaidClip }: Pick<SpaceActionApi, "listMaids" | "readMaidPicture" | "readMaidClip">): MaidSource | null {
  if (!listMaids || !readMaidPicture) return null;
  return {
    list: () => listMaids({}),
    async picture({ id, revision }, scene) {
      const { found, type, data, problem } = await readMaidPicture({ id, revision, scene });
      if (!found || !data) throw new Error(`메이드 그림을 읽지 못했습니다: ${scene} ${problem ?? ""}`.trim());
      return `data:${type};base64,${data}`;
    },
    ...(readMaidClip && {
      async clip({ id, revision: pictures }: MaidEntry, { scene, revision }: MaidClip) {
        const { found, type, data, problem } = await readMaidClip({ id, pictures, scene, revision });
        if (!found || !data) throw new Error(`메이드 영상을 읽지 못했습니다: ${scene} ${problem ?? ""}`.trim());
        return decodeInSlices(data, type);
      },
    }),
  };
}

export function createAttachmentDesk(api: Pick<SpaceActionApi, "uploadAttachment" | "discardAttachment" | "readAttachment">): AttachmentDesk | null {
  if (!api.uploadAttachment || !api.discardAttachment || !api.readAttachment) return null;
  return {
    upload: async (attachment) => (await api.uploadAttachment!(attachment)).attachment,
    async discard(id) {
      await api.discardAttachment!({ id });
    },
    async picture(id, size) {
      const { found, type, data } = await withinRequestLimit(api.readAttachment!({ id, size }));
      if (!found || !data) throw new Error(`첨부 그림을 찾을 수 없습니다: ${id}`);
      return `data:${type};base64,${data}`;
    },
  };
}

export function createSpaceTransport(api: SpaceActionApi, options: SpaceTransportOptions = {}): RoomTransport & SaveNoticeSource {
  const replyTimeoutMs = options.replyTimeoutMs ?? DEFAULT_REPLY_TIMEOUT_MS;
  const replyWatchLimitMs = options.replyWatchLimitMs ?? DEFAULT_REPLY_WATCH_LIMIT_MS;
  const voicePollIntervalMs = options.voicePollIntervalMs ?? DEFAULT_VOICE_POLL_INTERVAL_MS;
  const firstVoiceWaitMs = options.firstVoiceWaitMs ?? DEFAULT_FIRST_VOICE_WAIT_MS;
  const nextVoiceWaitMs = options.nextVoiceWaitMs ?? DEFAULT_NEXT_VOICE_WAIT_MS;
  const readingMsPerChar = options.readingMsPerChar ?? DEFAULT_READING_MS_PER_CHAR;
  const minTextHoldMs = options.minTextHoldMs ?? DEFAULT_MIN_TEXT_HOLD_MS;
  const audioPlaybackPaddingMs = options.audioPlaybackPaddingMs ?? DEFAULT_AUDIO_PADDING_MS;
  const settingsReadTimeoutMs = options.settingsReadTimeoutMs ?? DEFAULT_SETTINGS_READ_TIMEOUT_MS;
  const settingsBadgeFallbackMs = options.settingsBadgeFallbackMs ?? DEFAULT_SETTINGS_BADGE_FALLBACK_MS;
  const getDeviceKind = options.getDeviceKind ?? currentDeviceKind;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? defaultSleep;

  const maids = createMaidSource({
    ...(api.listMaids ? { listMaids: (args) => api.listMaids!(args) } : {}),
    ...(api.readMaidPicture ? { readMaidPicture: (args) => api.readMaidPicture!(args) } : {}),
    ...(api.readMaidClip ? { readMaidClip: (args) => api.readMaidClip!(args) } : {}),
  });
  let saveTrouble: SaveTrouble | null = null;
  let saveNoticeListener: ((message: string | null) => void) | null = null;
  const tellSaveTrouble = () => saveNoticeListener?.(saveTrouble && SAVE_TROUBLE_TEXT[saveTrouble]);
  const settingsSync = new SpaceSettingsSync({
    onTrouble: (trouble) => {
      saveTrouble = trouble;
      tellSaveTrouble();
    },
    ...(api.setSetting ? { setSetting: (args) => api.setSetting!(args) } : {}),
    getDeviceKind,
    ...(options.settingsDebounceMs !== undefined ? { debounceMs: options.settingsDebounceMs } : {}),
    ...(options.settingsFrequentDebounceMs !== undefined ? { frequentDebounceMs: options.settingsFrequentDebounceMs } : {}),
  });
  let initialRoomState: ReturnType<SpaceActionApi["getRoomState"]> | null = null;

  const readSettledRoomState = async () => {
    const state = await api.getRoomState({});
    if (!isRecord(state.settings)) throw new Error("저장된 설정을 읽지 못했습니다.");
    return state;
  };

  const audioCache = new Map<string, ArrayBuffer>();
  const sceneVoices = new SceneVoices();
  const prerecorded = prerecordedVoices(api, now);
  const voiceFiles = [
    ...Object.entries(options.lineVoice ?? {}).map(([name, load]) => ({ name, load, path: `/${VOICE_FOLDER}${name}` })),
    ...Object.entries(options.emotionVoice ?? {}).map(([name, load]) => ({ name, load, path: `/${EMOTION_FOLDER}${name}` })),
  ];
  const touchVoices = [...new Set(Object.entries(options.lineVoice ?? {})
    .filter(([name]) => /^pat-\d+\.wav$/.test(name))
    .flatMap(([, voice]) => typeof voice === "string" ? [voice] : []))];
  const noticeListeners = new Set<(notice: RoomReplyNotice) => void>();
  const turnListeners = new Set<(id: number, activity: ReplyActivity | null, lines?: AttachedLine[]) => void>();
  const observedTurns = new Map<number, SpaceTurn>();
  const watches = new Map<number, TurnWatch>();
  const attachmentDesk = createAttachmentDesk(api);
  const answeredTurns = new Set<number>();
  const resends = new Map<number, Resend>();
  let unsentMessage: (OutgoingMessage & { messageId: string }) | null = null;
  let newestTurnId = 0;
  let sendsUnderway = 0;
  const queue: (Utterance | SceneJob)[] = [];
  let voiceTail: Promise<{ turnId: number; result: VoiceResult } | null> = Promise.resolve(null);
  let playing = false;
  let cueListener: ((cue: Cue, ageSeconds: number, isSnapshot: boolean, lineAt?: number) => void) | null = null;
  let contactListener: ((reached: boolean) => void) | null = null;
  let readListener: ((readAt: number) => void) | null = null;
  let markAnsweredReceipts: () => void = () => {};
  let settleLateSettings: ((settings: Record<string, string>) => void) | null = null;
  let disposed = false;
  let refreshingHistory = false;
  let loadedHistory = false;

  const activityOf = (turn: SpaceTurn): ReplyActivity => {
    const localNow = now();
    const serverNow = turn.observedAt ?? localNow;
    const created = Date.parse(turn.createdAt);
    const latest = Date.parse(turn.lastSegmentAt ?? turn.repliedAt ?? turn.createdAt);
    const localTimeOf = (at: number) => localNow - Math.max(0, serverNow - at);
    return {
      startedAt: localTimeOf(Number.isFinite(created) ? created : latest),
      quietSince: localTimeOf(Number.isFinite(latest) ? latest : Number.isFinite(created) ? created : -Infinity),
    };
  };

  const publishTurn = (turn: SpaceTurn, includeLines = true) => {
    const previous = observedTurns.get(turn.id);
    if (previous && (
      (previous.done && !turn.done) ||
      (previous.error && !turn.done && !turn.error) ||
      previous.segments.length > turn.segments.length ||
      JSON.stringify({ ...previous, observedAt: turn.observedAt }) === JSON.stringify(turn)
    )) return false;
    observedTurns.set(turn.id, turn);
    const activity = turn.dispatched && !turn.done && !turn.error ? activityOf(turn) : null;
    const lines = includeLines && turnListeners.size > 0 ? turnsToChatLines([turn]) : undefined;
    for (const listener of turnListeners) listener(turn.id, activity, lines);
    return true;
  };

  const clearActivity = (id: number) => {
    for (const listener of turnListeners) listener(id, null);
  };

  const emitNotice = (notice: RoomReplyNotice) => {
    for (const listener of noticeListeners) listener(notice);
  };

  const replyWatcher = new ReplyWatcher({
    timing: {
      pollMs: options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
      lateAfterMs: replyTimeoutMs,
      latePollMs: options.latePollIntervalMs ?? DEFAULT_LATE_POLL_INTERVAL_MS,
      giveUpAfterMs: replyWatchLimitMs,
    },
    now,
    sleep,
    onContact: (reached) => contactListener?.(reached),
  });

  const emitCue = (cue: Cue, lineAt?: number) => {
    if (disposed) return;
    cueListener?.(cue, 0, false, lineAt);
  };

  const stopped = (watch: TurnWatch) => disposed || watch.superseded;

  const supersede = (turnId: number) => {
    const watch = watches.get(turnId);
    if (!watch) return;
    watch.superseded = true;
    clearActivity(turnId);
    replyWatcher.wake();
    for (let index = queue.length - 1; index >= 0; index--) {
      const item = queue[index]!;
      if ("watch" in item && item.watch === watch) queue.splice(index, 1);
    }
  };

  const fetchVoice = async ({
    name,
    turnId,
    seq,
    waitMs,
    isStopped,
  }: {
    name: string;
    turnId: number;
    seq: number;
    waitMs: number;
    isStopped: () => boolean;
  }): Promise<VoiceResult> => {
    const audioUrl = `${SPACE_VOICE_PREFIX}${name}`;
    const deadline = now() + waitMs;
    let failures = 0;
    while (!disposed && !isStopped()) {
      try {
        const result = await api.readVoice({ name });
        if (disposed || isStopped()) break;
        failures = 0;
        if (result.found && result.audio) {
          const bytes = decodeBase64Bytes(result.audio);
          if (bytes.byteLength === 0) {
            options.onVoiceEvent?.({ kind: "failed", turnId, seq });
            return { ok: false, reason: "invalid" };
          }
          const durationSec = wavDurationSeconds(bytes);
          const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
          audioCache.set(audioUrl, buffer);
          options.onVoiceEvent?.({ kind: "ready", turnId, seq, audioUrl });
          return { ok: true, audioUrl, durationSec };
        }
        if (parseVoiceStatusState(result.status) === "error") {
          options.onVoiceEvent?.({ kind: "failed", turnId, seq });
          return { ok: false, reason: "error" };
        }
      } catch {
        if (++failures > VOICE_REQUEST_RETRIES) {
          options.onVoiceEvent?.({ kind: "failed", turnId, seq });
          return { ok: false, reason: "error" };
        }
      }
      if (now() >= deadline) {
        options.onVoiceEvent?.({ kind: "timeout", turnId, seq });
        return { ok: false, reason: "timeout" };
      }
      await sleep(voicePollIntervalMs * 2 ** Math.max(0, failures - 1));
    }
    return { ok: false, reason: "timeout" };
  };

  const fetchVoiceSegment = (watch: TurnWatch, seq: number, waitMs: number): Promise<VoiceResult> =>
    fetchVoice({
      name: `turn-${watch.turnId}-${seq}.wav`,
      turnId: watch.turnId,
      seq,
      waitMs,
      isStopped: () => stopped(watch),
    });

  const requestVoice = (watch: TurnWatch, seq: number): Promise<VoiceResult> => {
    const request = voiceTail.then((before) => {
      const sameTurn = before?.turnId === watch.turnId;
      const waitMs = !sameTurn
        ? firstVoiceWaitMs
        : !before.result.ok && before.result.reason === "timeout"
          ? Math.min(nextVoiceWaitMs, AFTER_TIMEOUT_VOICE_WAIT_MS)
          : nextVoiceWaitMs;
      return fetchVoiceSegment(watch, seq, waitMs);
    });
    voiceTail = request.then((result) => ({ turnId: watch.turnId, result }));
    return request;
  };

  const speak = async ({ watch, segment, at, voice, ready }: Utterance): Promise<void> => {
    const { turnId } = watch;
    const { seq } = segment;
    const display = segment.display.trim() || segment.text.trim();
    const expression = normalizeExpression(segment.expression);
    const motion = normalizeMotion(segment.motion);
    const spoken = { expression, params: {}, glasses: null };
    if (ready?.ok) {
      emitCue(
        {
          ...spoken,
          id: `space-${turnId}-${seq}`,
          motion,
          holdSec: Math.max(4, ready.durationSec + 1),
          audio: ready.audioUrl,
          text: segment.text,
          display,
        },
        at,
      );
      options.onVoiceEvent?.({ kind: "played", turnId, seq, audioUrl: ready.audioUrl });
      await sleep(ready.durationSec * 1000 + audioPlaybackPaddingMs);
      return;
    }
    emitCue(
      {
        ...spoken,
        id: `space-${turnId}-${seq}`,
        motion,
        holdSec: Math.max(12, firstVoiceWaitMs / 1000 + 5),
        audio: null,
        text: segment.text,
        display,
      },
      at,
    );
    const result = await voice;
    if (stopped(watch)) return;
    if (result.ok) {
      emitCue({
        ...spoken,
        id: `space-${turnId}-${seq}-audio`,
        motion: null,
        holdSec: Math.max(4, result.durationSec + 1),
        audio: result.audioUrl,
        text: null,
        display: null,
      });
      options.onVoiceEvent?.({ kind: "played", turnId, seq, audioUrl: result.audioUrl });
      await sleep(result.durationSec * 1000 + audioPlaybackPaddingMs);
    } else if (queue.length > 0) {
      await sleep(Math.max(minTextHoldMs, display.length * readingMsPerChar));
    }
  };

  const drain = async (): Promise<void> => {
    if (playing) return;
    playing = true;
    try {
      while (!disposed && queue.length > 0) {
        const item = queue.shift()!;
        if ("watch" in item) await speak(item);
        else await item.run();
      }
    } finally {
      playing = false;
    }
  };

  const runInTurn = (isCurrent: () => boolean, work: () => Promise<void>): Promise<void> =>
    new Promise((done) => {
      if (disposed) return done();
      queue.push({
        async run() {
          try {
            if (isCurrent()) await work();
          } catch {
          } finally {
            done();
          }
        },
        skip: done,
      });
      void drain();
    });

  const dropQueuedScenes = () => {
    for (let index = queue.length - 1; index >= 0; index--) {
      const item = queue[index]!;
      if ("watch" in item) continue;
      queue.splice(index, 1);
      item.skip();
    }
  };

  const roleplay = api.roleplayListWorlds
    ? createSpaceRoleplay(api as SpaceRoleplayActions, {
        runInTurn,
        dropQueuedScenes,
        fetchVoice,
        sleep,
        firstVoiceWaitMs,
        nextVoiceWaitMs,
        afterTimeoutVoiceWaitMs: Math.min(nextVoiceWaitMs, AFTER_TIMEOUT_VOICE_WAIT_MS),
        readingMsPerChar,
        minTextHoldMs,
      }, options.roleplayArt)
    : undefined;

  const spokeSince = ({ turnId }: TurnWatch) => sendsUnderway > 0 || newestTurnId > turnId;

  const enqueue = (watch: TurnWatch, segments: readonly SpaceReplySegment[], replyAt: number, textOnly: boolean): boolean => {
    const fresh = segments
      .filter((segment) => !watch.queuedSeqs.has(segment.seq) && (segment.display.trim() || segment.text.trim()))
      .sort((a, b) => a.seq - b.seq);
    if (fresh.length === 0 || stopped(watch)) return false;
    watch.received = true;
    restartWait(watch.wait, now());
    answeredTurns.add(watch.turnId);
    emitNotice({ kind: "clear", message: "", turnId: watch.turnId });
    for (const segment of fresh) {
      watch.queuedSeqs.add(segment.seq);
      const utterance: Utterance = {
        watch,
        segment,
        at: replyAt + segment.seq,
        voice: textOnly ? Promise.resolve<VoiceResult>({ ok: false, reason: "timeout" }) : requestVoice(watch, segment.seq),
        ready: null,
      };
      void utterance.voice.then((result) => {
        utterance.ready = result;
      });
      queue.push(utterance);
    }
    void drain();
    markAnsweredReceipts();
    return true;
  };

  const watchFor = (turnId: number, userText: string): TurnWatch => {
    const known = watches.get(turnId);
    if (known) return known;
    const watch: TurnWatch = { turnId, userText, wait: { quietSince: now(), saidLate: false }, superseded: false, held: false, following: false, received: false, queuedSeqs: new Set() };
    watches.set(turnId, watch);
    return watch;
  };

  const takeTurn = (watch: TurnWatch, turn: SpaceTurn | null, late: boolean): ReplyProgress => {
    if (watch.held) return "quiet";
    if (!turn) {
      clearActivity(watch.turnId);
      return "finished";
    }
    publishTurn(turn);
    const { turnId, userText } = watch;
    const heardMore = enqueue(watch, turn.segments, turnReplyAt(turn), late && spokeSince(watch));
    if (!turn.error && !turn.done) return heardMore ? "progress" : "quiet";
    if (turn.error) emitNotice({ kind: "error", message: turn.error, turnId, ...(watch.received ? {} : { retryText: userText || WORDLESS_RETRY }) });
    else emitNotice({ kind: "clear", message: "", turnId });
    return "finished";
  };

  const followTurn = (watch: TurnWatch, quietSince: number, tellsLate = true): void => {
    if (watch.following || stopped(watch)) return;
    const { turnId, userText } = watch;
    watch.following = true;
    restartWait(watch.wait, quietSince);
    void replyWatcher
      .follow({
        wait: watch.wait,
        isStopped: () => stopped(watch),
        ask: () => api.getTurn({ turnId }),
        take: ({ turn }, late) => takeTurn(watch, turn, late),
        onLate: () => {
          if (!tellsLate || watch.held) return;
          emitNotice(
            watch.received
              ? { kind: "timeout", message: REST_NOT_YET, turnId }
              : { kind: "timeout", message: NO_REPLY_YET, turnId, retryText: userText || WORDLESS_RETRY },
          );
        },
      })
      .finally(() => {
        watch.following = false;
        clearActivity(turnId);
      });
  };

  const receiveTurn = (watch: TurnWatch, turn: SpaceTurn, late: boolean): void => {
    if (takeTurn(watch, turn, late) !== "finished") followTurn(watch, now());
  };

  const sendToSpace = async ({ text, attachments }: OutgoingMessage, clientMessageId: string, force: boolean): Promise<SpaceTurn> => {
    sendsUnderway++;
    const { turn, deduped } = await api
      .sendMessage({ text, clientMessageId, ...(attachments.length > 0 ? { attachments: [...attachments] } : {}), ...(force ? { force: true } : {}) })
      .finally(() => {
        sendsUnderway--;
      });
    newestTurnId = Math.max(newestTurnId, turn.id);
    contactListener?.(true);
    emitNotice({ kind: "clear", message: "" });
    if (turn.error || (!turn.dispatched && !turn.done && !deduped)) {
      publishTurn(turn);
      emitNotice({
        kind: "error",
        message: turn.error ?? "뮤즈를 깨우지 못했습니다.",
        turnId: turn.id,
        retryText: text || WORDLESS_RETRY,
      });
      return turn;
    }
    if (!watches.has(turn.id)) readListener?.(now());
    receiveTurn(watchFor(turn.id, text), turn, false);
    return turn;
  };

  const sendTyped = async (message: OutgoingMessage): Promise<SpaceTurn> => {
    const isUnsent = unsentMessage?.text === message.text && unsentMessage.attachments.join() === message.attachments.join();
    const messageId = unsentMessage && isUnsent ? unsentMessage.messageId : createMessageId();
    try {
      const turn = await sendToSpace(message, messageId, false);
      unsentMessage = null;
      return turn;
    } catch (error) {
      unsentMessage = { ...message, messageId };
      throw error;
    }
  };

  const sendAgain = async (text: string, turnId: number): Promise<SpaceTurn> => {
    const watch = watchFor(turnId, text);
    watch.held = true;
    try {
      const { turn: original } = await withinRequestLimit(api.getTurn({ turnId }));
      contactListener?.(true);
      if (original && original.segments.length > 0) {
        watch.held = false;
        receiveTurn(watch, original, true);
        return original;
      }
      if (original && !original.userText && !original.attachments?.length) {
        supersede(turnId);
        emitNotice({ kind: "error", message: ATTACHMENTS_LOST, turnId });
        return original;
      }
      const resend = resends.get(turnId) ?? { messageId: createMessageId(), sent: false };
      resends.set(turnId, resend);
      const force = !resend.sent;
      resend.sent = true;
      const message = original?.attachments?.length
        ? { text: original.userText, attachments: original.attachments.map(({ id }) => id) }
        : { text, attachments: [] };
      const turn = await sendToSpace(message, resend.messageId, force);
      resends.delete(turnId);
      if (turn.id !== turnId) supersede(turnId);
      return turn;
    } finally {
      watch.held = false;
    }
  };

  const followUnfinished = (turns: readonly SpaceTurn[]): void => {
    for (const { id } of turns) newestTurnId = Math.max(newestTurnId, id);
    for (const turn of turns) {
      if (turn.done || turn.error || watches.has(turn.id)) continue;
      const heardAt = activityOf(turn).quietSince;
      if (now() - heardAt >= replyWatchLimitMs) continue;
      const watch = watchFor(turn.id, turn.userText);
      if (replyWatcher.isLate(heardAt)) {
        for (const { seq } of turn.segments) watch.queuedSeqs.add(seq);
        watch.received = turn.segments.length > 0;
      } else enqueue(watch, turn.segments, turnReplyAt(turn), false);
      followTurn(watch, heardAt, newestTurnId === turn.id);
    }
  };

  const acceptHistory = (turns: readonly SpaceTurn[], initial: boolean): void => {
    for (const { id } of turns) newestTurnId = Math.max(newestTurnId, id);
    for (const turn of turns) {
      const watch = watches.get(turn.id);
      if (watch?.following || watch?.held) continue;
      const previousError = observedTurns.get(turn.id)?.error;
      if (publishTurn(turn, !initial) && turn.error && turn.error !== previousError && turn.id === newestTurnId) {
        emitNotice({ kind: "error", message: turn.error, turnId: turn.id, ...(turn.segments.length ? {} : { retryText: turn.userText || WORDLESS_RETRY }) });
      }
    }
    followUnfinished(turns);
  };

  const refreshHistory = async (): Promise<void> => {
    if (disposed || !loadedHistory || refreshingHistory || typeof document === "undefined" || document.hidden) return;
    refreshingHistory = true;
    try {
      const { turns } = await withinRequestLimit(api.getRoomState({}));
      if (!disposed) acceptHistory(turns, false);
    } catch {
    } finally {
      refreshingHistory = false;
    }
  };

  const receiptOf = ({ id, createdAt }: SpaceTurn) => ({ id, at: createdAt });

  const createUsageClient = (): AppDataClient => ({
    read() {
      return Promise.reject(new AppRequestError(501, "스페이스에서는 지원하지 않는 요청입니다."));
    },
    revision() {
      return Promise.reject(new AppRequestError(501, "스페이스에서는 지원하지 않는 요청입니다."));
    },
    write() {
      return Promise.reject(new AppRequestError(501, "스페이스에서는 지원하지 않는 요청입니다."));
    },
    async route(segments, routeOptions) {
      const isRefresh = segments[0] === "refresh" || routeOptions?.method === "POST";
      const state = await api.getUsage({ refresh: isRefresh });
      return new Response(JSON.stringify(state), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    },
  });

  const unsupportedAppClient = (id: string): AppDataClient => {
    const refuse = () => Promise.reject(new AppRequestError(501, `${id} 앱은 스페이스에서 지원하지 않는 앱입니다.`));
    return { read: refuse, revision: refuse, write: refuse, route: refuse };
  };

  const unavailable = () => Promise.resolve({ available: false, checkedAt: null, routines: [], requests: [], now: Date.now() });
  const routines: RoomRoutines = {
    read: () => api.getRoutineState ? withinRequestLimit(api.getRoutineState({})) : unavailable(),
    refresh: () => api.requestRoutineRefresh ? withinRequestLimit(api.requestRoutineRefresh({})) : unavailable(),
    add: (text) => api.requestRoutineAdd ? withinRequestLimit(api.requestRoutineAdd({ text })) : unavailable(),
    remove: (id) => api.requestRoutineRemove ? withinRequestLimit(api.requestRoutineRemove({ id })) : unavailable(),
    cancel: (requestId) => api.cancelRoutineRequest ? withinRequestLimit(api.cancelRoutineRequest({ requestId })) : unavailable(),
  };

  return {
    mode: "space",
    routines,
    ...(roleplay ? { roleplay } : {}),
    ...(api.drawingRounds ? { drawing: createSpaceDrawing(api as SpaceDrawingActions) } : {}),
    ...(options.drawingArt ? { drawingArt: options.drawingArt } : {}),
    registerDynamicApps: false,
    showFullscreenButton: true,
    ...(maids ? { maids } : {}),
    framePicture: (scene, placed, view, maidFace) => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      return maidFace ? frameMaid(maidFace, placed, view, rem) : frameScene(scene, placed, view, rem);
    },
    labels: SPACE_LABELS,
    async loadConfig() {
      return {
        cueUrl: "space://muse-room",
        runPlace: "space",
        audio: DEFAULT_AUDIO_SETTINGS,
        homeSleepMinutes: options.homeSleepMinutes ?? 10,
      };
    },
    async loadSceneCatalog() {
      if (options.scenes) return options.scenes;
      if (options.sceneEntries) {
        const catalog = parseSceneEntries(options.sceneEntries, sceneVoices);
        fetchGreetingVoices(catalog, (address) => {
          if (address.startsWith(PRERECORDED_VOICE_PREFIX)) {
            void prerecorded.load(address.slice(PRERECORDED_VOICE_PREFIX.length)).catch(() => {});
          } else {
            void sceneVoices.at(address)?.load().catch(() => {});
          }
        });
        return catalog;
      }
      if (options.loadScenes) return options.loadScenes();
      return new Map();
    },
    async loadHomeVoiceIndex() {
      return Object.keys(options.lineVoice ?? {});
    },
    async loadEmotionIndex() {
      return emotionIndexOf(options.emotionVoice ?? {});
    },
    ...(touchVoices.length > 0 && {
      async warmNextTouchVoice() {
        const name = touchVoices.shift();
        if (name) await prerecorded.load(name).catch(() => {});
        return touchVoices.length > 0;
      },
    }),
    createAppData(_cueUrl, id) {
      if (id === "usage") return createUsageClient();
      return unsupportedAppClient(id);
    },
    createVoiceDesk() {
      return {
        async ask() {
          return { audible: true, homeActive: true };
        },
        leave() {},
      };
    },
    createCueSource() {
      return {
        start(onCue, onContact) {
          cueListener = onCue;
          contactListener = onContact;
          onContact(true);
          return () => {
            roleplay?.stop();
            disposed = true;
            prerecorded.dispose();
            queue.length = 0;
            replyWatcher.wake();
            cueListener = null;
            contactListener = null;
          };
        },
      };
    },
    createInbox() {
      return {
        ...(attachmentDesk ? { attachments: attachmentDesk } : {}),
        replyTiming: { now, lateAfterMs: replyTimeoutMs, giveUpAfterMs: replyWatchLimitMs },
        async send(text, attachments = []) {
          return receiptOf(await sendTyped({ text, attachments }));
        },
        async retry(text, turnId) {
          return receiptOf(await (turnId === undefined ? sendToSpace({ text, attachments: [] }, createMessageId(), true) : sendAgain(text, turnId)));
        },
        watchReceipts(log, onRead) {
          readListener = onRead;
          markAnsweredReceipts = () => {
            const answered = log.pendingIds().filter((id) => answeredTurns.has(id));
            if (answered.length === 0) return;
            const fetchedAt = new Date(now()).toISOString();
            log.receive(answered, answered.map((id) => ({ id, fetchedAt })));
          };
          const timer = setInterval(() => markAnsweredReceipts(), RECEIPT_CHECK_MS);
          return () => {
            clearInterval(timer);
            markAnsweredReceipts = () => {};
            readListener = null;
          };
        },
        async loadHistory() {
          const booted = initialRoomState;
          initialRoomState = null;
          try {
            const state = await (booted ? booted.catch(() => api.getRoomState({})) : api.getRoomState({}));
            if (isRecord(state.settings)) settleLateSettings?.(state.settings);
            contactListener?.(true);
            if (!disposed) acceptHistory(state.turns, true);
            return turnsToChatLines(state.turns.map((turn) => observedTurns.get(turn.id) ?? turn));
          } finally {
            loadedHistory = true;
          }
        },
        refreshHistory,
        onTurnUpdate(listener) {
          turnListeners.add(listener);
          const timer = setInterval(() => void refreshHistory(), ROOM_HISTORY_CHECK_MS);
          const stopListening = browserPage.listen(() => void refreshHistory());
          return () => {
            clearInterval(timer);
            stopListening();
            turnListeners.delete(listener);
          };
        },
        onReplyNotice(listener) {
          noticeListeners.add(listener);
          return () => {
            noticeListeners.delete(listener);
          };
        },
      };
    },
    async loadAudio(audioUrl) {
      if (audioUrl.startsWith("data:")) return decodeDataUrl(audioUrl);
      if (audioUrl.startsWith(PRERECORDED_VOICE_PREFIX)) {
        return (await prerecorded.load(audioUrl.slice(PRERECORDED_VOICE_PREFIX.length))).slice(0);
      }
      const line = sceneVoices.at(audioUrl) ?? voiceFiles.find(({ path }) => audioUrl.endsWith(path));
      if (line) {
        try {
          if (typeof line.load === "string") return (await prerecorded.load(line.load)).slice(0);
          return decodeDataUrl((await line.load()).default);
        } catch (error) {
          console.warn(`대사 음성을 읽지 못했습니다: ${line.name}`, error);
          throw error;
        }
      }
      const cached = audioCache.get(audioUrl);
      if (cached) return cached.slice(0);
      throw new Error(`스페이스 음성 조각을 찾을 수 없습니다: ${audioUrl}`);
    },
    async loadSettings() {
      const firstRead = readSettledRoomState();
      initialRoomState = firstRead;
      firstRead.catch(() => {});
      let timer: ReturnType<typeof setTimeout> | null = null;
      const timeout = options.sleep
        ? sleep(settingsReadTimeoutMs).then(() => null)
        : new Promise<null>((resolve) => {
            timer = setTimeout(() => resolve(null), settingsReadTimeoutMs);
          });
      const state = await Promise.race([
        firstRead.catch(() => null),
        timeout,
      ]);
      if (timer !== null) clearTimeout(timer);
      const hydrated = state ? settingsSync.hydrate(state.settings) : {};
      const releaseStorage = useRemoteStorage(
        hydrated,
        (key, value) => settingsSync.saveLocalKey(key, value),
        state !== null,
      );
      let badgeFallbackTimer: ReturnType<typeof setTimeout> | null = null;
      let stopReading = () => {};
      const clearBadgeFallback = () => {
        if (badgeFallbackTimer === null) return;
        clearTimeout(badgeFallbackTimer);
        badgeFallbackTimer = null;
      };
      if (!state) {
        badgeFallbackTimer = setTimeout(() => {
          badgeFallbackTimer = null;
          revealRemoteStorage();
        }, settingsBadgeFallbackMs);
        const applyLate = (settings: Record<string, string>) => {
          settleLateSettings = null;
          clearBadgeFallback();
          stopReading();
          applyRemoteEntries(settingsSync.hydrate(settings));
        };
        settleLateSettings = applyLate;
        stopReading = readUntilAnswered(firstRead, readSettledRoomState, (late) => applyLate(late.settings));
      }
      const onPageHide = () => {
        void settingsSync.flush();
      };
      if (typeof window !== "undefined") window.addEventListener("pagehide", onPageHide);
      return () => {
        if (typeof window !== "undefined") window.removeEventListener("pagehide", onPageHide);
        settleLateSettings = null;
        clearBadgeFallback();
        stopReading();
        void settingsSync.flush();
        settingsSync.dispose();
        releaseStorage();
      };
    },
    onSaveNotice(listener) {
      saveNoticeListener = listener;
      if (saveTrouble) tellSaveTrouble();
      return () => {
        if (saveNoticeListener === listener) saveNoticeListener = null;
      };
    },
    async prepareRoom() {
      try {
        await api.prepareVoice({});
      } catch {
      }
    },
  };
}
