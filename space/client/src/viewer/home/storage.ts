// @ts-nocheck
const fallbackStore = new Map<string, string>();
let remoteStore: Map<string, string> | null = null;
let remoteHydrated = true;
let writeObserver: ((key: string, value: string) => void) | null = null;
const hydrateListeners = new Set<() => void>();

export function useRemoteStorage(
  entries: Readonly<Record<string, string>>,
  onWrite: (key: string, value: string) => void,
  hydrated = true,
): () => void {
  remoteStore = new Map();
  remoteHydrated = hydrated;
  writeObserver = onWrite;
  if (hydrated) applyRemoteEntries(entries);
  else for (const [key, value] of Object.entries(entries)) remoteStore.set(key, value);
  return () => {
    remoteStore = null;
    remoteHydrated = true;
    writeObserver = null;
  };
}

export function isStorageHydrated(): boolean {
  return !remoteStore || remoteHydrated;
}

export function revealRemoteStorage(): void {
  if (!remoteStore || remoteHydrated) return;
  remoteHydrated = true;
  for (const listener of hydrateListeners) listener();
}

export function applyRemoteEntries(entries: Readonly<Record<string, string>>): void {
  if (!remoteStore) return;
  remoteHydrated = true;
  for (const [key, value] of Object.entries(entries)) remoteStore.set(key, value);
  for (const listener of hydrateListeners) listener();
}

export function onStorageHydrated(listener: () => void): () => void {
  hydrateListeners.add(listener);
  return () => {
    hydrateListeners.delete(listener);
  };
}

export function readRawStored(key: string): string | null {
  if (remoteStore) return remoteStore.get(key) ?? null;
  try {
    return localStorage.getItem(key);
  } catch {
    return fallbackStore.get(key) ?? null;
  }
}

export function writeRawStored(key: string, value: string): void {
  if (remoteStore) {
    remoteStore.set(key, value);
    writeObserver?.(key, value);
    return;
  }
  try {
    localStorage.setItem(key, value);
  } catch {
    fallbackStore.set(key, value);
  }
}

export function readStored(key: string): unknown {
  try {
    return JSON.parse(readRawStored(key) ?? "null");
  } catch {
    return null;
  }
}

export function writeStored(key: string, value: unknown): void {
  writeRawStored(key, JSON.stringify(value));
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
