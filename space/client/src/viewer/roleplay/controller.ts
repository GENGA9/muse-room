// @ts-nocheck
import type { PlayerEdit, RoleplayApi, Segment, SessionSummary, SessionView, Turn, WorldSummary } from "./contract";

export type ScreenName = "lobby" | "start" | "story";

export interface RoleplayTimerHost {
  setTimeout(callback: () => void, ms: number): ReturnType<typeof setTimeout>;
  clearTimeout(id: ReturnType<typeof setTimeout>): void;
}

export interface RoleplayControllerOptions {
  api: RoleplayApi;
  pollMs?: number;
  onSegment?(session: SessionView, turn: Turn, segment: Segment): void | Promise<void>;
  onInterrupt?(): void;
  onChange(snapshot: RoleplaySnapshot): void;
  timers?: RoleplayTimerHost;
}

export interface RoleplaySnapshot {
  screen: ScreenName;
  worlds: WorldSummary[];
  sessions: SessionSummary[];
  selectedWorld: WorldSummary | null;
  session: SessionView | null;
  loadingLobby: boolean;
  starting: boolean;
  sending: boolean;
  saving: boolean;
  importing: boolean;
  rewindingTurnId: number | null;
  removingSessionId: string | null;
  pendingActionText: string | null;
  draft: string;
  notice: string | null;
  importWarnings: readonly string[];
  error: string | null;
  freshSegmentKeys: ReadonlySet<string>;
}

const DEFAULT_POLL_MS = 1000;
const OVERDUE_POLL_FACTOR = 5;
const EDIT_NOT_NOW = "답을 기다리는 동안에는 저장할 수 없어요. 답이 온 뒤에 다시 저장해 주세요.";
const EDIT_IN_TURN = "앞서 누른 저장을 마치는 중이에요. 잠시 뒤 다시 눌러 주세요.";
const EDIT_FAILED = "저장하지 못했어요. 다시 시도해 주세요.";

const defaultTimers: RoleplayTimerHost = {
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (id) => clearTimeout(id),
};

export function segmentKey(turnId: number, seq: number): string {
  return `${turnId}:${seq}`;
}

function collectSegmentKeys(session: SessionView): Set<string> {
  const keys = new Set<string>();
  for (const turn of session.turns) {
    for (const segment of turn.segments) {
      keys.add(segmentKey(turn.id, segment.seq));
    }
  }
  return keys;
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  return fallback;
}

function makeClientMessageId(counter: number): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `msg-${Date.now()}-${counter}`;
}

export class RoleplayController {
  private readonly api: RoleplayApi;
  private readonly pollMs: number;
  private readonly onSegment?: (session: SessionView, turn: Turn, segment: Segment) => void | Promise<void>;
  private readonly onChange: (snapshot: RoleplaySnapshot) => void;
  private readonly onInterrupt?: () => void;
  private readonly timers: RoleplayTimerHost;

  private screen: ScreenName = "lobby";
  private worlds: WorldSummary[] = [];
  private sessions: SessionSummary[] = [];
  private selectedWorld: WorldSummary | null = null;
  private session: SessionView | null = null;
  private loadingLobby = false;
  private starting = false;
  private sending = false;
  private saving: Promise<string | null> | null = null;
  private importing = false;
  private rewindingTurnId: number | null = null;
  private removingSessionId: string | null = null;
  private pendingActionText: string | null = null;
  private draft = "";
  private notice: string | null = null;
  private importWarnings: readonly string[] = [];
  private error: string | null = null;
  private pollError: string | null = null;
  private navigation = 0;
  private lobbyRequest = 0;

  private opened = false;
  private disposed = false;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private pollGeneration = 0;
  private playbackGeneration = 0;
  private messageCounter = 0;
  private seenSegments = new Set<string>();
  private freshSegmentKeys = new Set<string>();
  private segmentQueue: Promise<void> = Promise.resolve();

  constructor(options: RoleplayControllerOptions) {
    this.api = options.api;
    this.pollMs = options.pollMs ?? DEFAULT_POLL_MS;
    this.onSegment = options.onSegment;
    this.onChange = options.onChange;
    this.onInterrupt = options.onInterrupt;
    this.timers = options.timers ?? defaultTimers;
  }

  getSnapshot(): RoleplaySnapshot {
    return {
      screen: this.screen,
      worlds: this.worlds,
      sessions: this.sessions,
      selectedWorld: this.selectedWorld,
      session: this.session,
      loadingLobby: this.loadingLobby,
      starting: this.starting,
      sending: this.sending,
      saving: this.saving !== null,
      importing: this.importing,
      rewindingTurnId: this.rewindingTurnId,
      removingSessionId: this.removingSessionId,
      pendingActionText: this.pendingActionText,
      draft: this.draft,
      notice: this.notice,
      importWarnings: this.importWarnings,
      error: this.error ?? this.pollError,
      freshSegmentKeys: this.freshSegmentKeys,
    };
  }

  open(): void {
    if (this.disposed) return;
    this.opened = true;
    if (this.screen === "lobby") {
      void this.refreshLobby();
    } else if (this.screen === "story" && this.session?.state === "waiting" && this.rewindingTurnId === null) {
      this.schedulePoll();
    }
    this.emit();
  }

  close(): void {
    if (this.disposed) return;
    this.opened = false;
    if (this.screen !== "story") this.navigation += 1;
    this.stopPolling();
    this.interruptPlayback();
  }

  dispose(): void {
    this.disposed = true;
    this.opened = false;
    this.stopPolling();
    this.interruptPlayback();
  }

  setDraft(value: string): void {
    this.draft = value;
  }

  clearMessages(): void {
    if (this.notice === null && this.error === null && this.pollError === null) return;
    this.notice = null;
    this.importWarnings = [];
    this.error = null;
    this.pollError = null;
    this.emit();
  }

  showLobby(): void {
    this.navigation += 1;
    this.stopPolling();
    this.interruptPlayback();
    this.screen = "lobby";
    this.selectedWorld = null;
    this.sending = false;
    this.rewindingTurnId = null;
    this.pendingActionText = null;
    this.error = null;
    this.pollError = null;
    this.notice = null;
    this.importWarnings = [];
    this.emit();
    if (this.opened && !this.disposed) {
      void this.refreshLobby();
    }
  }

  selectWorld(world: WorldSummary): void {
    this.navigation += 1;
    this.selectedWorld = world;
    this.screen = "start";
    this.error = null;
    this.notice = null;
    this.emit();
  }

  async refreshLobby(): Promise<void> {
    if (this.disposed) return;
    const request = ++this.lobbyRequest;
    const navigation = this.navigation;
    this.loadingLobby = true;
    this.error = null;
    this.emit();
    try {
      const [worlds, sessions] = await Promise.all([this.api.listWorlds(), this.api.listSessions()]);
      if (this.disposed || request !== this.lobbyRequest) return;
      this.worlds = worlds;
      this.sessions = sessions;
    } catch (err) {
      if (!this.disposed && request === this.lobbyRequest && navigation === this.navigation) {
        this.error = errorMessage(err, "목록을 불러오지 못했어요.");
      }
    } finally {
      if (!this.disposed && request === this.lobbyRequest) {
        this.loadingLobby = false;
        if (this.screen === "lobby") this.emit();
      }
    }
  }

  async startWorld(input: { worldId: string; greetingId?: string; playerName?: string }): Promise<void> {
    if (this.disposed || this.starting) return;
    const navigation = this.navigation;
    this.starting = true;
    this.error = null;
    this.notice = null;
    this.emit();
    try {
      const session = await this.api.start(input);
      if (this.disposed) return;
      if (navigation !== this.navigation) {
        if (this.opened && this.screen === "lobby") await this.refreshLobby();
        return;
      }
      this.interruptPlayback();
      this.seenSegments = new Set<string>();
      this.freshSegmentKeys = new Set<string>();
      this.pendingActionText = null;
      this.draft = "";
      this.screen = "story";
      this.selectedWorld = null;
      this.applySession(session, true);
    } catch (err) {
      if (this.disposed || navigation !== this.navigation) return;
      this.error = errorMessage(err, "이야기를 시작하지 못했어요.");
    } finally {
      if (!this.disposed) {
        this.starting = false;
        this.emit();
      }
    }
  }

  async openSession(sessionId: string): Promise<void> {
    if (this.disposed || this.starting) return;
    const navigation = this.navigation;
    this.starting = true;
    this.error = null;
    this.notice = null;
    this.emit();
    try {
      const session = await this.api.open(sessionId);
      if (this.disposed || navigation !== this.navigation) return;
      this.navigation += 1;
      this.sending = false;
      this.rewindingTurnId = null;
      this.pollError = null;
      this.interruptPlayback();
      this.seenSegments = collectSegmentKeys(session);
      this.freshSegmentKeys = new Set<string>();
      this.pendingActionText = null;
      this.draft = "";
      this.screen = "story";
      this.selectedWorld = null;
      this.applySession(session, false);
    } catch (err) {
      if (this.disposed || navigation !== this.navigation) return;
      this.error = errorMessage(err, "이야기를 열지 못했어요.");
    } finally {
      if (!this.disposed) {
        this.starting = false;
        this.emit();
      }
    }
  }

  editStory(edit: PlayerEdit): Promise<string | null> {
    const { session } = this;
    if (this.disposed || this.screen !== "story" || !session || !this.api.edit) return Promise.resolve(EDIT_FAILED);
    if (this.saving !== null) return Promise.resolve(EDIT_IN_TURN);
    if (this.sending || this.rewindingTurnId !== null || session.state === "waiting") return Promise.resolve(EDIT_NOT_NOW);
    const navigation = this.navigation;
    const saving = this.saveEdit(session, edit, navigation).then((problem) => {
      this.saving = null;
      if (this.isCurrentStory(session.id, navigation)) this.emit();
      return problem;
    });
    this.saving = saving;
    this.emit();
    return saving;
  }

  private async saveEdit(session: SessionView, edit: PlayerEdit, navigation: number): Promise<string | null> {
    try {
      const updated = await this.api.edit!({ sessionId: session.id, revision: session.revision, edit });
      if (this.isCurrentStory(session.id, navigation)) this.applySession(updated, false);
      return null;
    } catch (err) {
      await this.readAgain(session, navigation);
      return errorMessage(err, EDIT_FAILED);
    }
  }

  private async readAgain(session: SessionView, navigation: number): Promise<void> {
    try {
      const latest = await this.api.open(session.id);
      if (this.isCurrentStory(session.id, navigation) && latest.revision !== session.revision) this.applySession(latest, true);
    } catch {
      return;
    }
  }

  async sendAction(rawText: string, fromDraft: boolean): Promise<boolean> {
    if (this.saving !== null) await this.saving;
    if (this.disposed || this.screen !== "story" || !this.session) return false;
    const text = rawText.trim();
    if (!text) return false;
    if (this.sending || this.session.state === "waiting") return false;

    const targetSessionId = this.session.id;
    const navigation = this.navigation;
    const sentDraft = this.draft;
    this.interruptPlayback();
    this.sending = true;
    this.pendingActionText = text;
    if (fromDraft) this.draft = "";
    this.error = null;
    this.notice = null;
    this.emit();

    try {
      this.messageCounter += 1;
      const updated = await this.api.act({
        sessionId: targetSessionId,
        text,
        clientMessageId: makeClientMessageId(this.messageCounter),
      });
      if (!this.isCurrentStory(targetSessionId, navigation)) return false;
      this.pendingActionText = null;
      const recordedInTurn = updated.turns.some((turn) => turn.playerText === text);
      const recordedPending = Boolean(updated.pendingText);
      if (this.opened && fromDraft && this.draft === "" && updated.state === "failed" && !recordedInTurn && !recordedPending) {
        this.draft = sentDraft;
      }
      this.applySession(updated, true);
      return true;
    } catch (err) {
      if (!this.isCurrentStory(targetSessionId, navigation)) return false;
      this.pendingActionText = null;
      if (!this.opened) return false;
      if (fromDraft && this.draft === "") this.draft = sentDraft;
      this.error = errorMessage(err, "보내지 못했어요. 다시 시도해 주세요.");
      return false;
    } finally {
      if (this.isCurrentStory(targetSessionId, navigation)) {
        this.sending = false;
        this.emit();
      }
    }
  }

  async retrySession(): Promise<void> {
    if (this.saving !== null) await this.saving;
    if (this.disposed || this.screen !== "story" || !this.session || this.sending) return;
    if (this.session.state === "waiting" && !this.session.overdue) return;
    const targetSessionId = this.session.id;
    const navigation = this.navigation;
    this.interruptPlayback();
    this.sending = true;
    this.error = null;
    this.emit();
    try {
      const updated = await this.api.retry({ sessionId: targetSessionId });
      if (!this.isCurrentStory(targetSessionId, navigation)) return;
      this.applySession(updated, true);
    } catch (err) {
      if (!this.opened || !this.isCurrentStory(targetSessionId, navigation)) return;
      this.error = errorMessage(err, "다시 시도하지 못했어요.");
    } finally {
      if (this.isCurrentStory(targetSessionId, navigation)) {
        this.sending = false;
        this.emit();
      }
    }
  }

  async rewindToTurn(turnId: number): Promise<void> {
    if (this.saving !== null) await this.saving;
    if (this.disposed || this.screen !== "story" || !this.session || this.rewindingTurnId !== null) return;
    const targetSessionId = this.session.id;
    const navigation = this.navigation;
    this.stopPolling();
    this.interruptPlayback();
    this.rewindingTurnId = turnId;
    this.error = null;
    this.emit();
    try {
      const updated = await this.api.rewind({ sessionId: targetSessionId, turnId });
      if (!this.isCurrentStory(targetSessionId, navigation)) return;
      this.seenSegments = collectSegmentKeys(updated);
      this.freshSegmentKeys = new Set<string>();
      this.pendingActionText = null;
      this.applySession(updated, false);
    } catch (err) {
      if (!this.opened || !this.isCurrentStory(targetSessionId, navigation)) return;
      this.error = errorMessage(err, "되돌리지 못했어요.");
      this.schedulePoll();
    } finally {
      if (this.isCurrentStory(targetSessionId, navigation)) {
        this.rewindingTurnId = null;
        this.emit();
      }
    }
  }

  private isCurrentStory(sessionId: string, navigation: number): boolean {
    return !this.disposed && navigation === this.navigation && this.screen === "story" && this.session?.id === sessionId;
  }

  async removeSession(sessionId: string): Promise<void> {
    if (this.disposed || this.removingSessionId !== null) return;
    this.removingSessionId = sessionId;
    this.error = null;
    this.emit();
    try {
      await this.api.remove(sessionId);
      if (this.disposed) return;
      this.sessions = this.sessions.filter((item) => item.id !== sessionId);
      if (this.session?.id === sessionId) {
        this.interruptPlayback();
        this.pendingActionText = null;
        this.session = null;
      }
    } catch (err) {
      if (this.disposed) return;
      this.error = errorMessage(err, "이야기를 지우지 못했어요.");
    } finally {
      if (!this.disposed) {
        this.removingSessionId = null;
        this.emit();
      }
    }
  }

  async importWorld(input: { fileName: string; base64: string }): Promise<WorldSummary | null> {
    if (this.disposed || this.importing) return null;
    this.importing = true;
    this.error = null;
    this.notice = null;
    this.importWarnings = [];
    this.emit();
    try {
      const world = await this.api.importWorld(input);
      if (this.disposed) return null;
      this.worlds = [world, ...this.worlds.filter((item) => item.id !== world.id)];
      this.notice = `'${world.name}' 세계를 가져왔어요.`;
      this.importWarnings = world.warnings ?? [];
      return world;
    } catch (err) {
      if (this.disposed) return null;
      this.error = errorMessage(err, "세계 파일을 가져오지 못했어요.");
      return null;
    } finally {
      if (!this.disposed) {
        this.importing = false;
        this.emit();
      }
    }
  }

  private applySession(session: SessionView, emitNewSegments: boolean): void {
    this.session = session;
    if (emitNewSegments) {
      const newlyArrived: { turn: Turn; segment: Segment; key: string }[] = [];
      const sortedTurns = [...session.turns].sort((a, b) => a.id - b.id);
      for (const turn of sortedTurns) {
        const sortedSegments = [...turn.segments].sort((a, b) => a.seq - b.seq);
        for (const segment of sortedSegments) {
          const key = segmentKey(turn.id, segment.seq);
          if (!this.seenSegments.has(key)) {
            this.seenSegments.add(key);
            this.freshSegmentKeys.add(key);
            newlyArrived.push({ turn, segment, key });
          }
        }
      }
      if (newlyArrived.length > 0) {
        this.interruptPlayback();
        if (this.onSegment && this.opened) {
          const activeSessionId = session.id;
          const playback = this.playbackGeneration;
          for (const item of newlyArrived) {
            this.segmentQueue = this.segmentQueue.then(async () => {
              if (this.disposed || playback !== this.playbackGeneration || this.session?.id !== activeSessionId) return;
              await this.onSegment?.(session, item.turn, item.segment);
            }).catch(() => undefined);
          }
        }
      }
    }

    if (session.state === "waiting" && this.opened && !this.disposed && this.screen === "story") {
      this.schedulePoll();
    } else {
      this.stopPolling();
    }
    this.emit();
  }

  private schedulePoll(): void {
    this.stopPolling();
    if (!this.opened || this.disposed || this.screen !== "story" || this.session?.state !== "waiting") return;
    const generation = this.pollGeneration;
    const sessionId = this.session.id;
    const delay = this.session.overdue ? this.pollMs * OVERDUE_POLL_FACTOR : this.pollMs;
    this.pollTimer = this.timers.setTimeout(() => {
      this.pollTimer = null;
      void this.pollOnce(sessionId, generation);
    }, delay);
  }

  private async pollOnce(sessionId: string, generation: number): Promise<void> {
    if (
      this.disposed ||
      !this.opened ||
      generation !== this.pollGeneration ||
      this.screen !== "story" ||
      this.session?.id !== sessionId ||
      this.session.state !== "waiting"
    ) {
      return;
    }
    try {
      const latest = await this.api.open(sessionId);
      if (
        this.disposed ||
        !this.opened ||
        generation !== this.pollGeneration ||
        this.screen !== "story" ||
        this.session?.id !== sessionId
      ) {
        return;
      }
      const clearedError = this.pollError !== null && this.error === null;
      this.pollError = null;
      if (
        latest.revision > this.session.revision ||
        (latest.revision === this.session.revision &&
          (latest.state !== this.session.state || Boolean(latest.overdue) !== Boolean(this.session.overdue)))
      ) {
        this.applySession(latest, true);
      } else {
        if (clearedError) this.emit();
        this.schedulePoll();
      }
    } catch (err) {
      if (this.disposed || !this.opened || generation !== this.pollGeneration) return;
      const message = errorMessage(err, "상태를 확인하지 못했어요.");
      const changed = this.error === null && this.pollError !== message;
      this.pollError = message;
      if (changed) this.emit();
      if (this.session?.id === sessionId && this.session.state === "waiting") {
        this.schedulePoll();
      }
    }
  }

  private interruptPlayback(): void {
    this.playbackGeneration += 1;
    this.segmentQueue = Promise.resolve();
    this.onInterrupt?.();
  }

  private stopPolling(): void {
    this.pollGeneration += 1;
    if (this.pollTimer !== null) {
      this.timers.clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private emit(): void {
    if (this.disposed) return;
    this.onChange(this.getSnapshot());
  }
}
