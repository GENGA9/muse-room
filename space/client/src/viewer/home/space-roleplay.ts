// @ts-nocheck
import { EXPRESSION_NAMES } from "../expressions";
import { MOTION_NAMES } from "../motions";
import { createRoleplayArt, type RoleplayArtFiles } from "../roleplay/art";
import { createAddedPictures, type AddedPictureActions } from "./added-pictures";
import { fitImportRequest, type ImportRequest } from "../roleplay/import-file";
import type { PlayerEditInput, RoleplayApi, Segment, SessionSummary, SessionView, Turn, WorldSummary } from "../roleplay/contract";
import type { RoomRoleplay, RoomScene, RoomSceneCue } from "./room-transport";

export interface SpaceScreenResult {
  problem: string | null;
  json: string | null;
}

export interface SpaceRoleplayActions extends AddedPictureActions {
  roleplayListWorlds(args: Record<string, never>): Promise<SpaceScreenResult>;
  roleplayListSessions(args: Record<string, never>): Promise<SpaceScreenResult>;
  roleplayStart(args: { worldId: string; greetingId?: string; playerName?: string }): Promise<SpaceScreenResult>;
  roleplayOpen(args: { sessionId: string }): Promise<SpaceScreenResult>;
  roleplayAct(args: { sessionId: string; text: string; clientMessageId: string }): Promise<SpaceScreenResult>;
  roleplayRetry(args: { sessionId: string }): Promise<SpaceScreenResult>;
  roleplayRewind(args: { sessionId: string; turnId: number }): Promise<SpaceScreenResult>;
  roleplayEdit?(args: PlayerEditInput): Promise<SpaceScreenResult>;
  roleplayRemove(args: { sessionId: string }): Promise<SpaceScreenResult>;
  roleplayImportWorld(args: ImportRequest): Promise<SpaceScreenResult>;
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

interface PendingVoiceFetch {
  voiceKey: string;
  aborted: boolean;
  promise: Promise<SceneVoiceResult>;
}

const MAX_SILENT_HOLD_MS = 6_000;
const POSE_HOLD_MARGIN_SEC = 5;
const MAX_VOICE_CACHE = 64;

async function screen<T>(call: Promise<SpaceScreenResult>): Promise<T> {
  const result = await call;
  if (result.problem !== null || result.json === null) throw new Error(result.problem ?? "스페이스의 답을 읽지 못했어요.");
  return JSON.parse(result.json) as T;
}

export function createSpaceRoleplayApi(actions: SpaceRoleplayActions): RoleplayApi {
  return {
    ...(actions.roleplayEdit ? { edit: (input: PlayerEditInput) => screen<SessionView>(actions.roleplayEdit!(input)) } : {}),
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
    importWorld: async (input) => {
      const { request, warning } = await fitImportRequest(input);
      const world = await screen<WorldSummary>(actions.roleplayImportWorld(request));
      return warning === null ? world : { ...world, warnings: [...(world.warnings ?? []), warning] };
    },
  };
}

export function createSpaceRoleplay(actions: SpaceRoleplayActions, host: SceneHost, artFiles?: RoleplayArtFiles): RoomRoleplay {
  let generation = 0;
  let playAttempt = 0;
  let pendingAbortGen = 0;
  let cancelPlaying: (() => void) | null = null;
  const timedOutVoiceKeys = new Set<string>();
  const heardVoiceKeys = new Set<string>();
  const voiceCache = new Map<string, Extract<SceneVoiceResult, { ok: true }>>();
  const inFlight = new Map<string, PendingVoiceFetch>();

  const rememberVoice = (name: string, result: Extract<SceneVoiceResult, { ok: true }>) => {
    if (voiceCache.has(name)) voiceCache.delete(name);
    voiceCache.set(name, result);
    while (voiceCache.size > MAX_VOICE_CACHE) {
      const oldest = voiceCache.keys().next().value;
      if (oldest === undefined) break;
      voiceCache.delete(oldest);
    }
  };

  const abortInFlight = (keepVoiceKey: string | null) => {
    for (const [name, entry] of [...inFlight.entries()]) {
      if (keepVoiceKey !== null && entry.voiceKey === keepVoiceKey) continue;
      entry.aborted = true;
      inFlight.delete(name);
    }
  };

  const play = (current: () => boolean, scene: RoomScene, cue: RoomSceneCue, holdMs: number) =>
    host.runInTurn(current, async () => {
      if (!current()) return;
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

  const requestVoice = (name: string, turnId: number, seq: number, voiceKey: string, waitMs: number): Promise<SceneVoiceResult> => {
    const cached = voiceCache.get(name);
    if (cached) return Promise.resolve(cached);
    const existing = inFlight.get(name);
    if (existing && !existing.aborted) return existing.promise;
    const entry: PendingVoiceFetch = {
      voiceKey,
      aborted: false,
      promise: Promise.resolve({ ok: false, reason: "timeout" }),
    };
    entry.promise = host
      .fetchVoice({
        name,
        turnId,
        seq,
        waitMs,
        isStopped: () => entry.aborted,
      })
      .then((result) => {
        if (inFlight.get(name) === entry) inFlight.delete(name);
        if (result.ok) {
          heardVoiceKeys.add(voiceKey);
          rememberVoice(name, result);
        } else if (result.reason === "timeout" && !entry.aborted) {
          timedOutVoiceKeys.add(voiceKey);
        }
        return result;
      });
    inFlight.set(name, entry);
    return entry.promise;
  };

  const prefetchNext = (turn: Turn, segment: Segment): void => {
    const { voiceKey, segments } = turn;
    if (!voiceKey || !Array.isArray(segments) || segments.length === 0) return;
    const next = [...segments]
      .sort((a, b) => a.seq - b.seq)
      .find((item) => item.seq > segment.seq && item.hasVoice);
    if (!next) return;
    const nextSeq = next.seq + 1;
    const nextName = `rp-${voiceKey}-${nextSeq}.wav`;
    if (voiceCache.has(nextName) || inFlight.has(nextName)) return;
    void requestVoice(nextName, turn.id, nextSeq, voiceKey, voiceWaitFor(voiceKey));
  };

  const perform = async (session: SessionView, turn: Turn, segment: Segment, scene: RoomScene): Promise<void> => {
    const started = generation;
    pendingAbortGen = 0;
    const current = () => started === generation;
    const { voiceKey } = turn;
    abortInFlight(voiceKey ?? null);
    prefetchNext(turn, segment);

    const seq = segment.seq + 1;
    const pose = {
      id: `roleplay-${voiceKey ?? session.id}-${turn.id}-${seq}`,
      expression: EXPRESSION_NAMES.find((name) => name === segment.expression) ?? "normal",
      motion: MOTION_NAMES.find((name) => name === segment.motion) ?? null,
    };
    const silentMs = Math.min(MAX_SILENT_HOLD_MS, Math.max(host.minTextHoldMs, segment.text.length * host.readingMsPerChar));
    const silent = { ...pose, audio: null, holdSec: silentMs / 1000 + POSE_HOLD_MARGIN_SEC };
    if (!segment.hasVoice || !voiceKey) return play(current, scene, silent, silentMs);

    const name = `rp-${voiceKey}-${seq}.wav`;
    const cached = voiceCache.get(name);
    if (cached) {
      playAttempt += 1;
      await play(
        current,
        scene,
        {
          ...pose,
          id: `${pose.id}-voice-${playAttempt}`,
          audio: cached.audioUrl,
          holdSec: Math.max(4, cached.durationSec + 1),
        },
        0,
      );
      return;
    }

    const waitMs = voiceWaitFor(voiceKey);
    const voicePromise = requestVoice(name, turn.id, seq, voiceKey, waitMs);
    await play(current, scene, { ...silent, holdSec: waitMs / 1000 + POSE_HOLD_MARGIN_SEC }, 0);
    if (!current()) return;
    const voice = await voicePromise;
    if (!current()) return;
    if (!voice.ok) {
      return play(current, scene, { ...silent, id: `${pose.id}-silent`, motion: null }, silentMs);
    }
    playAttempt += 1;
    await play(
      current,
      scene,
      { ...pose, id: `${pose.id}-voice-${playAttempt}`, motion: null, audio: voice.audioUrl, holdSec: Math.max(4, voice.durationSec + 1) },
      0,
    );
  };

  const pictures = createAddedPictures(actions, createRoleplayArt(artFiles));

  return {
    api: pictures.withPictures(createSpaceRoleplayApi(actions)),
    art: pictures.art,
    perform,
    stop() {
      generation += 1;
      const stoppedAt = generation;
      pendingAbortGen = stoppedAt;
      host.dropQueuedScenes();
      cancelPlaying?.();
      cancelPlaying = null;
      queueMicrotask(() => {
        if (generation === stoppedAt && pendingAbortGen === stoppedAt) {
          abortInFlight(null);
        }
      });
    },
  };
}
