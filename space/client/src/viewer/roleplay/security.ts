// @ts-nocheck
export const MAX_IMPORT_BYTES = 20 * 1024 * 1024;
export const MAX_CARD_BYTES = 2 * 1024 * 1024;
export const MAX_COVER_BYTES = 200 * 1024;
export const MAX_REQUEST_CHARS = 900_000;

const SAFE_DATA_IMAGE = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;
const ALLOWED_IMPORT_EXT = /\.(?:json|png)$/i;

export function isSafeCoverUrl(url: string | null | undefined): boolean {
  return typeof url === "string" && SAFE_DATA_IMAGE.test(url);
}

export function validateImportFile(file: { name: string; size: number }): string | null {
  if (!ALLOWED_IMPORT_EXT.test(file.name)) {
    return "JSON 또는 PNG 세계 파일만 가져올 수 있어요.";
  }
  if (file.size <= 0) {
    return "비어 있는 파일은 가져올 수 없어요.";
  }
  if (file.size > MAX_IMPORT_BYTES) {
    return "파일 크기는 20MB 이하만 가능해요.";
  }
  if (/\.json$/i.test(file.name) && file.size > MAX_CARD_BYTES) {
    return "세계 파일은 2MB까지 가져올 수 있어요.";
  }
  return null;
}

export interface SubmitKeyEvent {
  key: string;
  shiftKey: boolean;
  isComposing?: boolean;
  keyCode?: number;
}

export function shouldSubmitOnKeyDown(event: SubmitKeyEvent, composing: boolean): boolean {
  if (event.key !== "Enter") return false;
  if (event.shiftKey) return false;
  if (composing || event.isComposing || event.keyCode === 229) return false;
  return true;
}

export function clampBarPercent(value: number, min: number | null, max: number | null): number {
  const low = min ?? 0;
  const high = max ?? 100;
  if (!Number.isFinite(value) || !Number.isFinite(low) || !Number.isFinite(high) || high <= low) {
    return 0;
  }
  return Math.min(100, Math.max(0, ((value - low) / (high - low)) * 100));
}

export function formatTurnCount(turnCount: number): string {
  return `${Math.max(0, Math.floor(turnCount))}턴`;
}

export function formatRelativeTime(timestamp: number, now = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (diffSec < 60) return "방금 전";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}분 전`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour}시간 전`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 7) return `${diffDay}일 전`;
  const date = new Date(timestamp);
  return `${date.getFullYear()}.${String(date.getMonth() + 1).padStart(2, "0")}.${String(date.getDate()).padStart(2, "0")}`;
}
