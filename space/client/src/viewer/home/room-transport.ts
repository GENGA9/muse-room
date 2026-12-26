// @ts-nocheck
import type { AudioSettings } from "../audio/settings";
import type { RunPlace } from "../config";
import type { Cue } from "../cue/schema";
import type { VoiceDesk } from "../cue/voice-turn";
import type { ChatLine } from "../desktop/chat-log";
import type { ReceiptLog } from "../desktop/read-receipts";
import type { ExpressionName } from "../expressions";
import type { MotionName } from "../motions";
import type { RoleplayArt } from "../roleplay/art";
import type { RoleplayApi, Segment, SessionView, Turn } from "../roleplay/contract";
import type { AppDataClient } from "./app-data";
import type { ConnectionState } from "./connection";
import type { PictureRect } from "./clip-manifest";
import type { Placement, Size } from "./cover-geometry";
import type { MaidSource } from "./maid-set";
import type { SceneCatalog } from "./scene-choice";
import type { Schedule } from "./steady-timer";

export interface RoomConfig {
  cueUrl: string;
  runPlace: RunPlace;
  audio: AudioSettings;
  homeSleepMinutes: number;
  modelUrl?: string;
}

export interface RoomReplyNotice {
  kind: "timeout" | "error" | "clear";
  message: string;
  turnId?: number;
  retryText?: string;
}

export interface RoomLabels {
  connection: Record<ConnectionState, string>;
  lost: string;
  restored: string;
  sendFailed: string;
  sendFailedShort: string;
}

export interface RoomVoiceDesk extends VoiceDesk {
  leave(): void;
}

export interface RoomCueSource {
  start(
    onCue: (cue: Cue, ageSeconds: number, isSnapshot: boolean, lineAt?: number) => void,
    onContact: (reached: boolean) => void,
    schedule: Schedule,
  ): () => void;
}

export interface RoomInbox {
  send(text: string): Promise<{ id: number; at: string }>;
  watchReceipts(log: ReceiptLog, onRead: (readAt: number) => void): () => void;
  loadHistory?(): Promise<ChatLine[]>;
  retry?(text: string, turnId?: number): Promise<{ id: number; at: string }>;
  onReplyNotice?(listener: (notice: RoomReplyNotice) => void): () => void;
}

export interface RoomSceneCue {
  id: string;
  expression: ExpressionName;
  motion: MotionName | null;
  audio: string | null;
  holdSec: number;
}

export interface RoomScene {
  play(cue: RoomSceneCue): Promise<void>;
  rest(): void;
}

export interface RoomRoleplay {
  readonly api: RoleplayApi;
  readonly art?: RoleplayArt;
  perform(session: SessionView, turn: Turn, segment: Segment, scene: RoomScene): Promise<void>;
  stop(): void;
}

export interface RoomTransport {
  readonly roleplay?: RoomRoleplay;
  readonly mode: "http" | "space";
  loadConfig(query: URLSearchParams): Promise<RoomConfig>;
  loadSceneCatalog(): Promise<SceneCatalog>;
  loadHomeVoiceIndex(folderUrl: string): Promise<string[]>;
  loadEmotionIndex?(folderUrl: string): Promise<unknown>;
  createAppData(cueUrl: string, id: string): AppDataClient;
  createVoiceDesk(cueUrl: string): RoomVoiceDesk;
  createCueSource(cueUrl: string): RoomCueSource;
  createInbox(cueUrl: string): RoomInbox;
  loadAudio?(audioUrl: string): Promise<ArrayBuffer>;
  loadSettings?(): Promise<(() => void) | void>;
  prepareRoom?(): Promise<void>;
  registerDynamicApps?: boolean;
  showFullscreenButton?: boolean;
  framePicture?(scene: string, placed: Placement, view: Size, maidFace?: PictureRect): Placement | null;
  readonly maids?: MaidSource;
  labels?: RoomLabels;
}
