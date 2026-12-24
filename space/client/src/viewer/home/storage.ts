const fallbackStore = new Map<string, string>();

export function readRawStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return fallbackStore.get(key) ?? null;
  }
}

export function writeRawStored(key: string, value: string): void {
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
