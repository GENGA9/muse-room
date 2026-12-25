export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
export const MAX_TEXT = 4000;
export const MAX_COVER_BYTES = 200 * 1024;

const COVER_DATA_URL = /^data:image\/(?:png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/;

export function safeCover(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > MAX_COVER_BYTES * 2) return null;
  const payload = COVER_DATA_URL.exec(value)?.[1];
  if (payload === undefined || Math.floor(payload.replace(/=+$/, '').length * 3 / 4) > MAX_COVER_BYTES) return null;
  return value;
}

export function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function safeKey(key: string): boolean {
  return key !== '__proto__' && key !== 'prototype' && !Object.hasOwn(Object.prototype, key);
}

export function safeJson(value: unknown, maxDepth = 32): boolean {
  if (maxDepth < 0) return false;
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(item => safeJson(item, maxDepth - 1));
  return record(value) && Object.entries(value).every(([key, item]) => safeKey(key) && safeJson(item, maxDepth - 1));
}

export function parseJson(text: string, maxDepth = 32): unknown {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('JSON을 읽을 수 없습니다.');
  }
  if (!safeJson(data, maxDepth)) throw new Error('JSON의 중첩 또는 값이 허용 범위를 벗어났습니다.');
  return data;
}

export function copy<T>(value: T): T {
  return structuredClone(value);
}
