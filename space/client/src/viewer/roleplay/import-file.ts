// @ts-nocheck
import { MAX_CARD_BYTES, MAX_COVER_BYTES } from "./security";

export interface ImportPayload {
  fileName: string;
  base64: string;
  cover?: string;
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const CARD_TEXT_KEYS = new Set(["yumina", "ccv3", "chara"]);
const COVER_SIDES = [480, 360, 240];
const COVER_QUALITIES = [0.86, 0.72, 0.6];

function isCardTextChunk(bytes: Uint8Array, dataStart: number, dataEnd: number): boolean {
  const part = bytes.subarray(dataStart, dataEnd);
  const zero = part.indexOf(0);
  if (zero < 4 || zero > 6) return false;
  return CARD_TEXT_KEYS.has(String.fromCharCode(...part.subarray(0, zero)));
}

export function isPng(bytes: Uint8Array): boolean {
  return PNG_SIGNATURE.every((byte, index) => bytes[index] === byte);
}

export function stripPngImage(bytes: Uint8Array): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const kept = [bytes.subarray(0, PNG_SIGNATURE.length)];
  let offset = PNG_SIGNATURE.length;
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    const end = dataEnd + 4;
    if (end > bytes.length) break;
    const type = String.fromCharCode(...bytes.subarray(offset + 4, dataStart));
    if (type === "IHDR" || type === "IEND" || (type === "tEXt" && isCardTextChunk(bytes, dataStart, dataEnd))) {
      kept.push(bytes.subarray(offset, end));
    }
    if (type === "IEND") {
      const stripped = new Uint8Array(kept.reduce((sum, part) => sum + part.length, 0));
      let at = 0;
      for (const part of kept) {
        stripped.set(part, at);
        at += part.length;
      }
      return stripped;
    }
    offset = end;
  }
  throw new Error("PNG 파일이 손상되어 읽을 수 없어요.");
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  }
  return btoa(binary);
}

export function dataUrlBytes(dataUrl: string): number {
  const payload = dataUrl.slice(dataUrl.indexOf(",") + 1).replace(/=+$/, "");
  return Math.floor((payload.length * 3) / 4);
}

async function shrinkCover(file: Blob): Promise<string | null> {
  if (typeof createImageBitmap !== "function") return null;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return null;
  }
  try {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) return null;
    for (const side of COVER_SIDES) {
      const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      for (const quality of COVER_QUALITIES) {
        const cover = canvas.toDataURL("image/jpeg", quality);
        if (cover.startsWith("data:image/jpeg") && dataUrlBytes(cover) <= MAX_COVER_BYTES) return cover;
      }
    }
    return null;
  } finally {
    bitmap.close();
  }
}

export async function prepareImport(
  file: File,
  makeCover: (file: Blob) => Promise<string | null> = shrinkCover,
): Promise<ImportPayload> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!isPng(bytes)) {
    if (bytes.length > MAX_CARD_BYTES) throw new Error("세계 파일은 2MB까지 가져올 수 있어요.");
    return { fileName: file.name, base64: bytesToBase64(bytes) };
  }
  const stripped = stripPngImage(bytes);
  if (stripped.length > MAX_CARD_BYTES) throw new Error("카드에 담긴 글이 2MB를 넘어 가져올 수 없어요.");
  const cover = await makeCover(file);
  return { fileName: file.name, base64: bytesToBase64(stripped), ...(cover ? { cover } : {}) };
}
