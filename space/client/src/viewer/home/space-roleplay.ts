// @ts-nocheck
import { EXPRESSION_NAMES } from "../expressions";
import { MOTION_NAMES } from "../motions";
import { createRoleplayArt, type RoleplayArtFiles } from "../roleplay/art";
import type { RoleplayApi, Segment, SessionSummary, SessionView, Turn, WorldSummary } from "../roleplay/contract";
import type { RoomRoleplay, RoomScene, RoomSceneCue } from "./room-transport";

export interface SpaceScreenResult {
  problem: string | null;
  json: string | null;
}

export interface SpaceRoleplayActions {
  roleplayListWorlds(args: Record<string, never>): Promise<SpaceScreenResult>;
  roleplayListSessions(args: Record<string, never>): Promise<SpaceScreenResult>;
  roleplayStart(args: { worldId: string; greetingId?: string; playerName?: string }): Promise<SpaceScreenResult>;
  roleplayOpen(args: { sessionId: string }): Promise<SpaceScreenResult>;
  roleplayAct(args: { sessionId: string; text: string; clientMessageId: string }): Promise<SpaceScreenResult>;
  roleplayRetry(args: { sessionId: string }): Promise<SpaceScreenResult>;
  roleplayRewind(args: { sessionId: string; turnId: number }): Promise<SpaceScreenResult>;
  roleplayRemove(args: { sessionId: string }): Promise<SpaceScreenResult>;
  roleplayImportWorld(args: { fileName: string; base64: string; cover?: string }): Promise<SpaceScreenResult>;
}

export type SceneVoiceResult =
  | { ok: true; audioUrl: string; durationSec: number }
  | { ok: false; reason: "error" | "timeout" | "invalid" };

export interface SceneHost {
  runInTurn(isCurrent: () => boolean, work: () => Promise<void>): Promise<void>;
  dropQueuedScenes(): void;
  fetchVoice(request: { name: string; turnId: number; seq: number; waitMs: number; isStopped: () => boolean }): Promise<SceneVoiceResult>;
  sleep(ms: number): Promise<void>;
  firstVoiceWaitMs: number;
  nextVoiceWaitMs: number;
  afterTimeoutVoiceWaitMs: number;
  readingMsPerChar: number;
  minTextHoldMs: number;
}

const MAX_SILENT_HOLD_MS = 6_000;
const POSE_HOLD_MARGIN_SEC = 5;

async function screen<T>(call: Promise<SpaceScreenResult>): Promise<T> {
  const result = await call;
  if (result.problem !== null || result.json === null) throw new Error(result.problem ?? "스페이스의 답을 읽지 못했어요.");
  return JSON.parse(result.json) as T;
}

export function createSpaceRoleplayApi(actions: SpaceRoleplayActions): RoleplayApi {
  return {
    listWorlds: () => screen<WorldSummary[]>(actions.roleplayListWorlds({})),
    listSessions: () => screen<SessionSummary[]>(actions.roleplayListSessions({})),
    start: (input) => screen<SessionView>(actions.roleplayStart(input)),
    open: (sessionId) => screen<SessionView>(actions.roleplayOpen({ sessionId })),
    act: (input) => screen<SessionView>(actions.roleplayAct(input)),
    retry: (input) => screen<SessionView>(actions.roleplayRetry(input)),
    rewind: (input) => screen<SessionView>(actions.roleplayRewind(input)),
    remove: async (sessionId) => {
      await screen<null>(actions.roleplayRemove({ sessionId }));
    },
    importWorld: (input) => screen<WorldSummary>(actions.roleplayImportWorld(input)),
  };
}

export function createSpaceRoleplay(actions: SpaceRoleplayActions, host: SceneHost, artFiles?: RoleplayArtFiles): RoomRoleplay {
  let generation = 0;
  let cancelPlaying: (() => void) | null = null;
  const timedOutVoiceKeys = new Set<string>();
  const heardVoiceKeys = new Set<string>();

  const play = (current: () => boolean, scene: RoomScene, cue: RoomSceneCue, holdMs: number) =>
    host.runInTurn(current, async () => {
      const cancelled = new Promise<void>((resolve) => {
        cancelPlaying = () => {
          scene.rest();
          resolve();
        };
      });
      const shown = scene.play(cue);
      await Promise.race([cue.audio ? shown : host.sleep(holdMs), cancelled]);
      cancelPlaying = null;
    });

  const voiceWaitFor = (voiceKey: string): number => {
    if (timedOutVoiceKeys.has(voiceKey)) return host.afterTimeoutVoiceWaitMs;
    return heardVoiceKeys.has(voiceKey) ? host.nextVoiceWaitMs : host.firstVoiceWaitMs;
  };

  const perform = async (session: SessionView, turn: Turn, segment: Segment, scene: RoomScene): Promise<void> => {
    const started = generation;
    const current = () => started === generation;
    const { voiceKey } = turn;
    const seq = segment.seq + 1;
    const pose = {
      id: `roleplay-${voiceKey ?? session.id}-${turn.id}-${seq}`,
      expression: EXPRESSION_NAMES.find((name) => name === segment.expression) ?? "normal",
      motion: MOTION_NAMES.find((name) => name === segment.motion) ?? null,
    };
    const silentMs = Math.min(MAX_SILENT_HOLD_MS, Math.max(host.minTextHoldMs, segment.text.length * host.readingMsPerChar));
    const silent = { ...pose, audio: null, holdSec: silentMs / 1000 + POSE_HOLD_MARGIN_SEC };
    if (!segment.hasVoice || !voiceKey) return play(current, scene, silent, silentMs);

    const waitMs = voiceWaitFor(voiceKey);
    await play(current, scene, { ...silent, holdSec: waitMs / 1000 + POSE_HOLD_MARGIN_SEC }, 0);
    if (!current()) return;
    const voice = await host.fetchVoice({
      name: `rp-${voiceKey}-${seq}.wav`,
      turnId: turn.id,
      seq,
      waitMs,
      isStopped: () => !current(),
    });
    if (!current()) return;
    if (!voice.ok) {
      if (voice.reason === "timeout") timedOutVoiceKeys.add(voiceKey);
      return play(current, scene, { ...silent, id: `${pose.id}-silent`, motion: null }, silentMs);
    }
    heardVoiceKeys.add(voiceKey);
    await play(
      current,
      scene,
      { ...pose, id: `${pose.id}-voice`, motion: null, audio: voice.audioUrl, holdSec: Math.max(4, voice.durationSec + 1) },
      0,
    );
  };

  return {
    api: createSpaceRoleplayApi(actions),
    art: createRoleplayArt(artFiles),
    perform,
    stop() {
      generation += 1;
      host.dropQueuedScenes();
      cancelPlaying?.();
      cancelPlaying = null;
    },
  };
}
