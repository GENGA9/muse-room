// @ts-nocheck
import { NOTICE_LIMIT, parseNoticeLog } from "./notice-log";
import { isPhoneViewport, PHONE_QUERY } from "./phone-screen";
import { isRecord } from "./storage";
import { parseTodos } from "./todo-list";

export type DeviceKind = "desktop" | "mobile";

export const TEXT_SIZE_LOCAL_KEY = "muse.home.text-size";
export const TEXT_SIZE_DEVICE_QUERY = `${PHONE_QUERY}, (pointer: coarse) and (max-height: 640px)`;
export const MUSIC_LOCAL_KEY = "muse.home.music";
const TEXT_DEVICE_LOCAL_KEYS: ReadonlySet<string> = new Set([TEXT_SIZE_LOCAL_KEY, MUSIC_LOCAL_KEY]);

export const SPACE_SETTING_MAX_LENGTH: Readonly<Record<string, number>> = {
  voice: 120,
  scene: 40,
  maid: 160,
  usage: 120,
  reactions: 160,
  "chat-seen": 40,
  notices: 16_384,
  todos: 200_000,
  "windows:desktop": 4_096,
  "windows:mobile": 4_096,
  "dialogue-tucked:desktop": 16,
  "dialogue-tucked:mobile": 16,
  "text-size:desktop": 16,
  "text-size:mobile": 16,
  "music:desktop": 48,
  "music:mobile": 48,
};

const SHARED_LOCAL_TO_SERVER: Readonly<Record<string, string>> = {
  "muse.home.scene": "scene",
  "muse.home.maid": "maid",
  "muse.home.voice": "voice",
  "muse.home.usage": "usage",
  "muse.home.reactions": "reactions",
  "muse.home.chat-seen": "chat-seen",
  "muse.home.notices": "notices",
  "muse.home.todos": "todos",
};

const DEVICE_LOCAL_TO_SERVER: Readonly<Record<string, string>> = {
  "muse.home.windows": "windows",
  "muse.home.dialogue-tucked": "dialogue-tucked",
  [TEXT_SIZE_LOCAL_KEY]: "text-size",
  [MUSIC_LOCAL_KEY]: "music",
};

const FREQUENT_SERVER_KEYS = new Set(["windows:desktop", "windows:mobile", "voice"]);

const DEFAULT_DEBOUNCE_MS = 80;
const DEFAULT_FREQUENT_DEBOUNCE_MS = 250;
const SAVE_RETRY_DELAYS_MS = [1_000, 3_000, 10_000];
const READ_RETRY_DELAYS_MS = [1_000, 2_000, 5_000, 10_000, 30_000];
const READ_ATTEMPT_LIMIT_MS = 20_000;
const WINDOWS_LOCAL_KEY = "muse.home.windows";

export function currentDeviceKind(): DeviceKind {
  return isPhoneViewport() ? "mobile" : "desktop";
}

export function textSizeDeviceKind(): DeviceKind {
  return typeof window !== "undefined" && window.matchMedia?.(TEXT_SIZE_DEVICE_QUERY).matches ? "mobile" : "desktop";
}

function decodeSceneSetting(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (typeof parsed === "string") return JSON.stringify(parsed);
  } catch {
  }
  return JSON.stringify(trimmed);
}

function encodeSceneSetting(raw: string): string | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === "string" && parsed.trim()) return parsed.trim();
  } catch {
  }
  const trimmed = raw.trim();
  return trimmed ? trimmed : null;
}

function decodeVoiceSetting(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === "off") return JSON.stringify({ on: false, volume: 1 });
  if (trimmed === "on") return JSON.stringify({ on: true, volume: 1 });
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (isRecord(parsed)) {
      const on = parsed.on !== false;
      const volume = typeof parsed.volume === "number" && parsed.volume >= 0 && parsed.volume <= 1 ? parsed.volume : 1;
      return JSON.stringify({ on, volume });
    }
  } catch {
  }
  return null;
}

function fitNoticesValue(raw: string, maxLength: number): string | null {
  if (raw.length <= maxLength) return raw;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || !Array.isArray(parsed.notices)) return null;
    const notices = [...parsed.notices];
    while (notices.length > 0) {
      notices.shift();
      const next = JSON.stringify({ ...parsed, notices });
      if (next.length <= maxLength) return next;
    }
    const empty = JSON.stringify({ ...parsed, notices: [] });
    return empty.length <= maxLength ? empty : null;
  } catch {
    return null;
  }
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function unionBy<T>(server: readonly T[], local: readonly T[], keyOf: (item: T) => string): T[] {
  const merged = new Map(server.map((item) => [keyOf(item), item]));
  for (const item of local) merged.set(keyOf(item), item);
  return [...merged.values()];
}

function mergeTodos(server: string, local: string): string {
  return JSON.stringify(unionBy(parseTodos(parseJson(server)), parseTodos(parseJson(local)), ({ id }) => id));
}

function mergeNotices(server: string, local: string): string {
  const before = parseNoticeLog(parseJson(server));
  const after = parseNoticeLog(parseJson(local));
  const clearedAt = Math.max(before.clearedAt, after.clearedAt);
  const notices = unionBy(before.notices, after.notices, ({ key }) => key)
    .filter(({ at }) => at > clearedAt)
    .sort((first, second) => first.at - second.at)
    .slice(-NOTICE_LIMIT);
  return JSON.stringify({ notices, seenAt: Math.max(before.seenAt, after.seenAt), clearedAt });
}

interface StoredWindow extends Record<string, unknown> {
  id: string;
}

function parseWindows(raw: string): StoredWindow[] {
  const parsed = parseJson(raw);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((entry): entry is StoredWindow => isRecord(entry) && typeof entry.id === "string");
}

function touchedWindowIds(raw: string): string[] {
  return parseWindows(raw)
    .filter((entry) => entry.open === true || entry.moved === true)
    .map(({ id }) => id);
}

function mergeWindows(server: string, local: string, touched: ReadonlySet<string>): string {
  const before = parseWindows(server);
  const after = parseWindows(local);
  const changed = after
    .filter((entry) => touched.has(entry.id) || !before.some(({ id }) => id === entry.id))
    .map((entry) => {
      const known = before.find(({ id }) => id === entry.id);
      return !known || entry.moved === true ? entry : { ...known, open: entry.open };
    });
  const untouched = before.filter((entry) => !changed.some(({ id }) => id === entry.id));
  return JSON.stringify([...untouched, ...changed]);
}

function mergeLateValue(localKey: string, server: string, local: string, touched: ReadonlySet<string>): string {
  switch (localKey) {
    case "muse.home.todos":
      return mergeTodos(server, local);
    case "muse.home.notices":
      return mergeNotices(server, local);
    case "muse.home.chat-seen":
      return String(Math.max(Number(server) || 0, Number(local) || 0));
    case WINDOWS_LOCAL_KEY:
      return mergeWindows(server, local, touched);
    default:
      return local;
  }
}

export function hydrateLocalSettings(
  serverSettings: Readonly<Record<string, string>>,
  deviceKind: DeviceKind = currentDeviceKind(),
  textDeviceKind: DeviceKind = deviceKind,
): Record<string, string> {
  const entries: Record<string, string> = {};
  for (const [localKey, serverKey] of Object.entries(SHARED_LOCAL_TO_SERVER)) {
    const raw = serverSettings[serverKey];
    if (typeof raw !== "string") continue;
    if (serverKey === "scene") {
      const decoded = decodeSceneSetting(raw);
      if (decoded) entries[localKey] = decoded;
      continue;
    }
    if (serverKey === "voice") {
      const decoded = decodeVoiceSetting(raw);
      if (decoded) entries[localKey] = decoded;
      continue;
    }
    entries[localKey] = raw;
  }
  for (const [localKey, baseKey] of Object.entries(DEVICE_LOCAL_TO_SERVER)) {
    const scope = TEXT_DEVICE_LOCAL_KEYS.has(localKey) ? textDeviceKind : deviceKind;
    const raw = serverSettings[`${baseKey}:${scope}`];
    if (typeof raw === "string") entries[localKey] = raw;
  }
  return entries;
}

function serverKeyOf(localKey: string, deviceKind: DeviceKind): string | undefined {
  const deviceBase = DEVICE_LOCAL_TO_SERVER[localKey];
  return SHARED_LOCAL_TO_SERVER[localKey] ?? (deviceBase ? `${deviceBase}:${deviceKind}` : undefined);
}

export function encodeLocalSetting(
  localKey: string,
  rawValue: string,
  deviceKind: DeviceKind = currentDeviceKind(),
): { key: string; value: string } | null {
  const serverKey = serverKeyOf(localKey, deviceKind);
  if (!serverKey) return null;
  const maxLength = SPACE_SETTING_MAX_LENGTH[serverKey];
  if (maxLength === undefined) return null;

  let value: string | null = rawValue;
  if (serverKey === "scene") value = encodeSceneSetting(rawValue);
  else if (serverKey === "notices") value = fitNoticesValue(rawValue, maxLength);

  if (value === null || value.length > maxLength) return null;
  return { key: serverKey, value };
}

interface PendingKeyState {
  desired: string;
  lastSaved: string | undefined;
  sending: string | undefined;
  failures: number;
  timer: ReturnType<typeof setTimeout> | null;
  inflightPromise: Promise<void> | null;
}

export type SaveTrouble = "failed" | "too-long";

export interface SpaceSettingsSyncOptions {
  onTrouble?: (trouble: SaveTrouble | null) => void;
  setSetting?: (args: { key: string; value: string }) => Promise<{ ok: boolean }>;
  getDeviceKind?: () => DeviceKind;
  debounceMs?: number;
  frequentDebounceMs?: number;
}

export class SpaceSettingsSync {
  private readonly setSetting: ((args: { key: string; value: string }) => Promise<{ ok: boolean }>) | undefined;
  private readonly getDeviceKind: () => DeviceKind;
  private readonly debounceMs: number;
  private readonly frequentDebounceMs: number;
  private readonly onTrouble: ((trouble: SaveTrouble | null) => void) | undefined;
  private readonly troubles = new Map<string, SaveTrouble>();
  private toldTrouble: SaveTrouble | null = null;
  private readonly states = new Map<string, PendingKeyState>();
  private readonly touchedWindows = new Set<string>();
  private unread: Map<string, string> | null = new Map();
  private disposed = false;

  constructor(options: SpaceSettingsSyncOptions = {}) {
    this.setSetting = options.setSetting;
    this.onTrouble = options.onTrouble;
    this.getDeviceKind = options.getDeviceKind ?? currentDeviceKind;
    this.debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
    this.frequentDebounceMs = options.frequentDebounceMs ?? DEFAULT_FREQUENT_DEBOUNCE_MS;
  }

  private settingDeviceKind(localKey: string): DeviceKind {
    return TEXT_DEVICE_LOCAL_KEYS.has(localKey) && this.getDeviceKind === currentDeviceKind
      ? textSizeDeviceKind()
      : this.getDeviceKind();
  }

  hydrate(serverSettings: Readonly<Record<string, string>>): Record<string, string> {
    const waiting = this.unread ?? new Map<string, string>();
    this.unread = null;
    for (const [key, value] of Object.entries(serverSettings)) {
      if (!(key in SPACE_SETTING_MAX_LENGTH) || typeof value !== "string") continue;
      this.states.set(key, this.createState(value, value));
    }
    const entries = hydrateLocalSettings(serverSettings, this.getDeviceKind(), this.settingDeviceKind(TEXT_SIZE_LOCAL_KEY));
    for (const [localKey, local] of waiting) {
      const server = entries[localKey];
      const value = server === undefined ? local : mergeLateValue(localKey, server, local, this.touchedWindows);
      entries[localKey] = value;
      this.saveLocalKey(localKey, value);
    }
    return entries;
  }

  saveLocalKey(localKey: string, rawValue: string): void {
    if (this.disposed) return;
    if (this.unread) {
      this.unread.set(localKey, rawValue);
      if (localKey === WINDOWS_LOCAL_KEY) {
        for (const id of touchedWindowIds(rawValue)) this.touchedWindows.add(id);
      }
      return;
    }
    if (!this.setSetting) return;
    const deviceKind = this.settingDeviceKind(localKey);
    const encoded = encodeLocalSetting(localKey, rawValue, deviceKind);
    if (!encoded) {
      const tooLongKey = serverKeyOf(localKey, deviceKind);
      if (tooLongKey && rawValue.length > SPACE_SETTING_MAX_LENGTH[tooLongKey]!) this.noteTrouble(tooLongKey, "too-long");
      return;
    }
    const { key, value } = encoded;
    if (this.troubles.get(key) === "too-long") this.noteTrouble(key, null);
    let state = this.states.get(key);
    if (!state) {
      state = this.createState(value, undefined);
      this.states.set(key, state);
    } else {
      const underway = state.inflightPromise !== null || state.timer !== null;
      if (state.desired === value && (underway || state.lastSaved === value)) return;
      state.desired = value;
    }
    state.failures = 0;
    this.clearTimer(state);
    if (state.lastSaved === value && state.inflightPromise === null) {
      this.noteTrouble(key, null);
      return;
    }
    this.schedule(key, state, FREQUENT_SERVER_KEYS.has(key) ? this.frequentDebounceMs : this.debounceMs);
  }

  async flush(): Promise<void> {
    if (this.disposed) return;
    const tasks: Promise<void>[] = [];
    for (const [key, state] of this.states) {
      this.clearTimer(state);
      const overtaken = state.inflightPromise !== null && state.sending !== state.desired;
      tasks.push(overtaken ? this.send(key, state).catch(() => {}) : this.drainKey(key));
    }
    await Promise.all(tasks);
  }

  dispose(): void {
    this.disposed = true;
    for (const state of this.states.values()) this.clearTimer(state);
  }

  private noteTrouble(key: string, trouble: SaveTrouble | null): void {
    if (trouble) this.troubles.set(key, trouble);
    else this.troubles.delete(key);
    const kinds = [...this.troubles.values()];
    const current = kinds.find((kind) => kind === "failed") ?? kinds[0] ?? null;
    if (this.disposed || current === this.toldTrouble) return;
    this.toldTrouble = current;
    this.onTrouble?.(current);
  }

  private createState(desired: string, lastSaved: string | undefined): PendingKeyState {
    return { desired, lastSaved, sending: undefined, failures: 0, timer: null, inflightPromise: null };
  }

  private clearTimer(state: PendingKeyState): void {
    if (state.timer === null) return;
    clearTimeout(state.timer);
    state.timer = null;
  }

  private schedule(key: string, state: PendingKeyState, delayMs: number): void {
    this.clearTimer(state);
    state.timer = setTimeout(() => {
      state.timer = null;
      void this.drainKey(key);
    }, delayMs);
  }

  private async send(key: string, state: PendingKeyState): Promise<void> {
    const value = state.desired;
    state.sending = value;
    const result = await this.setSetting!({ key, value });
    if (!result.ok) throw new Error(`설정을 저장하지 못했습니다: ${key}`);
    state.lastSaved = value;
    if (state.desired === value && this.troubles.get(key) === "failed") this.noteTrouble(key, null);
    this.resumeGivenUp();
  }

  private resumeGivenUp(): void {
    if (this.disposed) return;
    for (const [key, state] of this.states) {
      const idle = state.timer === null && state.inflightPromise === null;
      if (!idle || state.desired === state.lastSaved) continue;
      state.failures = 0;
      this.schedule(key, state, this.debounceMs);
    }
  }

  private async drainKey(key: string): Promise<void> {
    if (this.disposed || !this.setSetting) return;
    const state = this.states.get(key);
    if (!state) return;
    if (state.inflightPromise) {
      await state.inflightPromise;
      return;
    }
    if (state.desired === state.lastSaved) return;

    const run = async () => {
      while (!this.disposed && state.desired !== state.lastSaved) {
        const attempted = state.desired;
        try {
          await this.send(key, state);
          state.failures = 0;
        } catch {
          if (state.desired !== attempted) continue;
          const delay = SAVE_RETRY_DELAYS_MS[state.failures];
          if (delay === undefined) this.noteTrouble(key, "failed");
          else if (!this.disposed) {
            state.failures++;
            this.schedule(key, state, delay);
          }
          return;
        }
      }
    };

    state.inflightPromise = run().finally(() => {
      state.inflightPromise = null;
    });
    await state.inflightPromise;
  }
}

export function readUntilAnswered<T>(
  first: Promise<T>,
  read: () => Promise<T>,
  onAnswer: (answer: T) => void,
): () => void {
  let stopped = false;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    stopped = true;
    clearTimeout(timer);
  };
  const follow = (attempt: Promise<T>) => {
    let abandoned = false;
    const retry = () => {
      if (stopped || abandoned) return;
      abandoned = true;
      clearTimeout(timer);
      const delay = READ_RETRY_DELAYS_MS[Math.min(failures++, READ_RETRY_DELAYS_MS.length - 1)]!;
      timer = setTimeout(() => follow(read()), delay);
    };
    clearTimeout(timer);
    timer = setTimeout(retry, READ_ATTEMPT_LIMIT_MS);
    attempt.then((answer) => {
      if (stopped) return;
      stop();
      onAnswer(answer);
    }, retry);
  };
  follow(first);
  return stop;
}
