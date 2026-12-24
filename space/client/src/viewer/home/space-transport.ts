import { DEFAULT_AUDIO_SETTINGS } from "../audio/settings";
import type { Cue } from "../cue/schema";
import type { ChatLine } from "../desktop/chat-log";
import { EXPRESSION_NAMES, type ExpressionName } from "../expressions";
import { HOME_SCENES, sceneFolder } from "../home-scenes.mjs";
import { MOTION_NAMES, type MotionName } from "../motions";
import { AppRequestError, type AppDataClient } from "./app-data";
import { parseManifest } from "./clip-manifest";
import type { RoomDisabledApp, RoomLabels, RoomReplyNotice, RoomTransport } from "./room-transport";
import type { SceneCatalog, SceneSource } from "./scene-choice";
import { frameScene } from "./space-framing";
import { isRecord } from "./storage";
import type { UsageState } from "./usage-week";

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
  error: string | null;
  segments: SpaceReplySegment[];
}

export interface SpaceActionApi {
  getRoomState(args: Record<string, never>): Promise<{
    turns: SpaceTurn[];
    settings: Record<string, string>;
  }>;
  sendMessage(args: {
    text: string;
    clientMessageId?: string;
    force?: boolean;
  }): Promise<{
    turn: SpaceTurn;
    deduped: boolean;
  }>;
  getTurn(args: { turnId: number }): Promise<{ turn: SpaceTurn | null }>;
  readVoice(args: { name: string }): Promise<{
    found: boolean;
    audio: string;
    status: string | null;
  }>;
  prepareVoice(args: Record<string, never>): Promise<{ started: boolean }>;
  getUsage(args: { refresh?: boolean }): Promise<UsageState>;
  setSetting?(args: { key: string; value: string }): Promise<{ ok: boolean }>;
}

export interface SpaceTransportOptions {
  scenes?: SceneCatalog;
  sceneEntries?: readonly unknown[];
  loadScenes?: () => Promise<SceneCatalog>;
  homeVoiceFiles?: readonly string[];
  homeSleepMinutes?: number;
  replyTimeoutMs?: number;
  pollIntervalMs?: number;
  voicePollIntervalMs?: number;
  firstVoiceWaitMs?: number;
  nextVoiceWaitMs?: number;
  readingMsPerChar?: number;
  minTextHoldMs?: number;
  audioPlaybackPaddingMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  onVoiceEvent?: (event: {
    kind: "ready" | "failed" | "timeout" | "played";
    turnId: number;
    seq: number;
    audioUrl?: string;
  }) => void;
}

type VoiceResult =
  | { ok: true; audioUrl: string; durationSec: number }
  | { ok: false; reason: "error" | "timeout" | "invalid" };

interface TurnWatch {
  readonly turnId: number;
  superseded: boolean;
  received: boolean;
  readonly queuedSeqs: Set<number>;
}

interface Utterance {
  watch: TurnWatch;
  segment: SpaceReplySegment;
  voice: Promise<VoiceResult>;
  ready: VoiceResult | null;
}

const DEFAULT_REPLY_TIMEOUT_MS = 60_000;
const DEFAULT_POLL_INTERVAL_MS = 600;
const DEFAULT_VOICE_POLL_INTERVAL_MS = 400;
const DEFAULT_FIRST_VOICE_WAIT_MS = 25_000;
const DEFAULT_NEXT_VOICE_WAIT_MS = 20_000;
const AFTER_TIMEOUT_VOICE_WAIT_MS = 5_000;
const RECEIPT_CHECK_MS = 300;
const DEFAULT_READING_MS_PER_CHAR = 90;
const DEFAULT_MIN_TEXT_HOLD_MS = 1_500;
const DEFAULT_AUDIO_PADDING_MS = 150;
const MAX_AUDIO_WAIT_SEC = 60;
const MIN_AUDIO_WAIT_SEC = 0.25;
const SPACE_VOICE_PREFIX = "space-voice://";

export const SPACE_LABELS: RoomLabels = {
  connection: { checking: "뮤즈 확인 중", online: "뮤즈 연결됨", offline: "뮤즈 연결 끊김" },
  lost: "뮤즈와 연결이 끊겼습니다.",
  restored: "뮤즈에 다시 연결됐습니다.",
  sendFailed: "보내지 못했습니다. 스페이스 연결을 확인하세요.",
  sendFailedShort: "전송 실패 · 연결 확인",
};

export const SPACE_DISABLED_APPS: readonly RoomDisabledApp[] = [
  { id: "today", title: "오늘 보드", icon: "board", note: "준비 중" },
  { id: "ledger", title: "가계부", icon: "ledger", note: "준비 중" },
  { id: "library", title: "서재", icon: "library", note: "준비 중" },
  { id: "watch", title: "지켜보기", icon: "watch", note: "준비 중" },
];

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

function parseSceneEntries(entries: readonly unknown[]): SceneCatalog {
  const catalog = new Map<string, SceneSource>();
  for (const entry of entries) {
    if (!isRecord(entry) || !HOME_SCENES.some(({ id }) => id === entry.id)) continue;
    const folder = sceneFolder(entry.folder, "");
    if (typeof entry.id !== "string" || !folder || !entry.manifest) continue;
    try {
      const manifest = parseManifest(entry.manifest);
      const files = isRecord(entry.files)
        ? new Map(Object.entries(entry.files).filter((pair): pair is [string, string] => typeof pair[1] === "string"))
        : undefined;
      catalog.set(entry.id, { folder, manifest, ...(files && { files }) });
    } catch {
    }
  }
  return catalog;
}

export function turnsToChatLines(turns: readonly SpaceTurn[]): ChatLine[] {
  const lines: ChatLine[] = [];
  for (const turn of turns) {
    const baseAt = Date.parse(turn.createdAt) || 0;
    lines.push({
      key: `user:${turn.id}`,
      role: "user",
      text: turn.userText,
      at: baseAt,
      ...(turn.segments.length > 0 ? { receipt: "read" as const } : {}),
    });
    const replyAt = turn.repliedAt ? Date.parse(turn.repliedAt) || baseAt : baseAt;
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

export function createSpaceTransport(api: SpaceActionApi, options: SpaceTransportOptions = {}): RoomTransport {
  const replyTimeoutMs = options.replyTimeoutMs ?? DEFAULT_REPLY_TIMEOUT_MS;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const voicePollIntervalMs = options.voicePollIntervalMs ?? DEFAULT_VOICE_POLL_INTERVAL_MS;
  const firstVoiceWaitMs = options.firstVoiceWaitMs ?? DEFAULT_FIRST_VOICE_WAIT_MS;
  const nextVoiceWaitMs = options.nextVoiceWaitMs ?? DEFAULT_NEXT_VOICE_WAIT_MS;
  const readingMsPerChar = options.readingMsPerChar ?? DEFAULT_READING_MS_PER_CHAR;
  const minTextHoldMs = options.minTextHoldMs ?? DEFAULT_MIN_TEXT_HOLD_MS;
  const audioPlaybackPaddingMs = options.audioPlaybackPaddingMs ?? DEFAULT_AUDIO_PADDING_MS;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? defaultSleep;

  const audioCache = new Map<string, ArrayBuffer>();
  const noticeListeners = new Set<(notice: RoomReplyNotice) => void>();
  const watches = new Map<number, TurnWatch>();
  const answeredTurns = new Set<number>();
  const queue: Utterance[] = [];
  let voiceTail: Promise<{ turnId: number; result: VoiceResult } | null> = Promise.resolve(null);
  let playing = false;
  let cueListener: ((cue: Cue, ageSeconds: number, isSnapshot: boolean) => void) | null = null;
  let contactListener: ((reached: boolean) => void) | null = null;
  let readListener: ((readAt: number) => void) | null = null;
  let markAnsweredReceipts: () => void = () => {};
  let disposed = false;

  const emitNotice = (notice: RoomReplyNotice) => {
    for (const listener of noticeListeners) listener(notice);
  };

  const emitCue = (cue: Cue) => {
    if (disposed) return;
    cueListener?.(cue, 0, false);
  };

  const stopped = (watch: TurnWatch) => disposed || watch.superseded;

  const supersede = (turnId: number) => {
    const watch = watches.get(turnId);
    if (!watch) return;
    watch.superseded = true;
    for (let index = queue.length - 1; index >= 0; index--) {
      if (queue[index]!.watch === watch) queue.splice(index, 1);
    }
  };

  const fetchVoiceSegment = async (watch: TurnWatch, seq: number, waitMs: number): Promise<VoiceResult> => {
    const { turnId } = watch;
    const name = `turn-${turnId}-${seq}.wav`;
    const audioUrl = `${SPACE_VOICE_PREFIX}${name}`;
    const deadline = now() + waitMs;
    while (!stopped(watch)) {
      try {
        const result = await api.readVoice({ name });
        if (stopped(watch)) break;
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
        options.onVoiceEvent?.({ kind: "failed", turnId, seq });
        return { ok: false, reason: "error" };
      }
      if (now() >= deadline) {
        options.onVoiceEvent?.({ kind: "timeout", turnId, seq });
        return { ok: false, reason: "timeout" };
      }
      await sleep(voicePollIntervalMs);
    }
    return { ok: false, reason: "timeout" };
  };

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

  const speak = async ({ watch, segment, voice, ready }: Utterance): Promise<void> => {
    const { turnId } = watch;
    const { seq } = segment;
    const display = segment.display.trim() || segment.text.trim();
    const expression = normalizeExpression(segment.expression);
    const motion = normalizeMotion(segment.motion);
    const spoken = { expression, params: {}, glasses: null };
    if (ready?.ok) {
      emitCue({
        ...spoken,
        id: `space-${turnId}-${seq}`,
        motion,
        holdSec: Math.max(4, ready.durationSec + 1),
        audio: ready.audioUrl,
        text: segment.text,
        display,
      });
      options.onVoiceEvent?.({ kind: "played", turnId, seq, audioUrl: ready.audioUrl });
      await sleep(ready.durationSec * 1000 + audioPlaybackPaddingMs);
      return;
    }
    emitCue({
      ...spoken,
      id: `space-${turnId}-${seq}`,
      motion,
      holdSec: Math.max(12, firstVoiceWaitMs / 1000 + 5),
      audio: null,
      text: segment.text,
      display,
    });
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
      while (!disposed && queue.length > 0) await speak(queue.shift()!);
    } finally {
      playing = false;
    }
  };

  const enqueue = (watch: TurnWatch, segments: readonly SpaceReplySegment[]): boolean => {
    const fresh = segments
      .filter((segment) => !watch.queuedSeqs.has(segment.seq) && (segment.display.trim() || segment.text.trim()))
      .sort((a, b) => a.seq - b.seq);
    if (fresh.length === 0 || stopped(watch)) return false;
    watch.received = true;
    answeredTurns.add(watch.turnId);
    emitNotice({ kind: "clear", message: "" });
    for (const segment of fresh) {
      watch.queuedSeqs.add(segment.seq);
      const utterance: Utterance = { watch, segment, voice: requestVoice(watch, segment.seq), ready: null };
      void utterance.voice.then((result) => {
        utterance.ready = result;
      });
      queue.push(utterance);
    }
    void drain();
    markAnsweredReceipts();
    return true;
  };

  const watchTurn = (
    turnId: number,
    userText: string,
    initialSegments: readonly SpaceReplySegment[] = [],
    initialDone = false,
  ): void => {
    if (watches.has(turnId)) return;
    const watch: TurnWatch = { turnId, superseded: false, received: false, queuedSeqs: new Set() };
    watches.set(turnId, watch);
    if (initialSegments.length > 0) enqueue(watch, initialSegments);
    if (initialDone) return;

    void (async () => {
      let deadline = now() + replyTimeoutMs;
      while (!stopped(watch)) {
        if (now() >= deadline) {
          if (!watch.received) {
            emitNotice({ kind: "timeout", message: "60초 안에 뮤즈의 답이 도착하지 않았습니다.", turnId, retryText: userText });
          }
          return;
        }
        await sleep(pollIntervalMs);
        if (stopped(watch)) return;
        let response: { turn: SpaceTurn | null } | null = null;
        try {
          response = await api.getTurn({ turnId });
          contactListener?.(true);
        } catch {
          contactListener?.(false);
          continue;
        }
        if (stopped(watch)) return;
        const turn = response?.turn;
        if (!turn) return;
        if (enqueue(watch, turn.segments)) deadline = now() + replyTimeoutMs;
        if (turn.error) {
          if (!watch.received) emitNotice({ kind: "error", message: turn.error, turnId, retryText: userText });
          return;
        }
        if (turn.done) return;
      }
    })();
  };

  const sendToSpace = async (
    text: string,
    clientMessageId?: string,
    force?: boolean,
  ): Promise<{ id: number; at: string }> => {
    emitNotice({ kind: "clear", message: "" });
    const messageId = clientMessageId ?? createMessageId();
    const { turn } = await api.sendMessage({ text, clientMessageId: messageId, ...(force ? { force: true } : {}) });
    contactListener?.(true);
    if (!turn.dispatched) {
      emitNotice({
        kind: "error",
        message: turn.error ?? "뮤즈를 깨우지 못했습니다.",
        turnId: turn.id,
        retryText: text,
      });
      return { id: turn.id, at: turn.createdAt };
    }
    if (!watches.has(turn.id)) readListener?.(now());
    watchTurn(turn.id, text, turn.segments, turn.done);
    return { id: turn.id, at: turn.createdAt };
  };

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

  const unsupportedAppClient = (id: string): AppDataClient => ({
    read() {
      return Promise.reject(new AppRequestError(501, `${id} 앱은 스페이스에서 준비 중입니다.`));
    },
    revision() {
      return Promise.reject(new AppRequestError(501, `${id} 앱은 스페이스에서 준비 중입니다.`));
    },
    write() {
      return Promise.reject(new AppRequestError(501, `${id} 앱은 스페이스에서 준비 중입니다.`));
    },
    route() {
      return Promise.reject(new AppRequestError(501, `${id} 앱은 스페이스에서 준비 중입니다.`));
    },
  });

  return {
    mode: "space",
    registerDynamicApps: false,
    showFullscreenButton: true,
    framePicture: (scene, placed, view) =>
      frameScene(scene, placed, view, parseFloat(getComputedStyle(document.documentElement).fontSize)),
    labels: SPACE_LABELS,
    disabledApps: SPACE_DISABLED_APPS,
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
      if (options.sceneEntries) return parseSceneEntries(options.sceneEntries);
      if (options.loadScenes) return options.loadScenes();
      return new Map();
    },
    async loadHomeVoiceIndex() {
      return [...(options.homeVoiceFiles ?? [])];
    },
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
            disposed = true;
            queue.length = 0;
            cueListener = null;
            contactListener = null;
          };
        },
      };
    },
    createInbox() {
      return {
        send(text) {
          return sendToSpace(text);
        },
        retry(text, turnId) {
          if (turnId !== undefined) supersede(turnId);
          return sendToSpace(text, createMessageId(), true);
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
          const state = await api.getRoomState({});
          contactListener?.(true);
          for (const turn of state.turns) {
            const fresh = now() - (Date.parse(turn.createdAt) || 0) < replyTimeoutMs;
            if (turn.dispatched && !turn.done && !turn.error && fresh) watchTurn(turn.id, turn.userText, turn.segments);
          }
          return turnsToChatLines(state.turns);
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
      const cached = audioCache.get(audioUrl);
      if (cached) return cached.slice(0);
      throw new Error(`스페이스 음성 조각을 찾을 수 없습니다: ${audioUrl}`);
    },
    async prepareRoom() {
      try {
        await api.prepareVoice({});
      } catch {
      }
    },
  };
}
