// @ts-nocheck
import { byteText } from "../home/byte-text";
import { MAX_CARD_BYTES, MAX_COVER_BYTES, MAX_REQUEST_CHARS } from "./security";

export interface ImportPayload {
  fileName: string;
  base64: string;
  cover?: string;
}

export interface ImportRequest extends ImportPayload {
  packed?: "gzip";
}

export interface FittedImport {
  request: ImportRequest;
  warning: string | null;
}

export interface ImportFitTools {
  compress: (bytes: Uint8Array) => Promise<Uint8Array | null>;
  shrinkCover: (cover: string, maxChars: number) => Promise<string | null>;
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const CARD_TEXT_KEYS = new Set(["yumina", "ccv3", "chara"]);
const COVER_SIDES = [480, 360, 240];
const COVER_QUALITIES = [0.86, 0.72, 0.6];
const REFIT_COVER_SIDES = [...COVER_SIDES, 160, 96];
const COVER_DROPPED = "요청 용량 한도 때문에 표지 그림은 빼고 가져왔어요.";

function isCardTextChunk(bytes: Uint8Array, dataStart: number, dataEnd: number): boolean {
  const part = bytes.subarray(dataStart, dataEnd);
  const zero = part.indexOf(0);
  if (zero < 4 || zero > 6) return false;
  return CARD_TEXT_KEYS.has(byteText(part.subarray(0, zero)));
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
    const type = byteText(bytes.subarray(offset + 4, dataStart));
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

export function cardJsonOfPng(png: Uint8Array): Uint8Array | null {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const texts = new Map<string, Uint8Array>();
  let offset = PNG_SIGNATURE.length;
  while (offset + 12 <= png.length) {
    const dataStart = offset + 8;
    const dataEnd = dataStart + view.getUint32(offset);
    if (dataEnd + 4 > png.length) return null;
    if (byteText(png.subarray(offset + 4, dataStart)) === "tEXt" && isCardTextChunk(png, dataStart, dataEnd)) {
      const part = png.subarray(dataStart, dataEnd);
      const zero = part.indexOf(0);
      const keyword = byteText(part.subarray(0, zero));
      if (texts.has(keyword)) return null;
      texts.set(keyword, part.subarray(zero + 1));
    }
    offset = dataEnd + 4;
  }
  const keyword = ["yumina", "ccv3", "chara"].find((name) => texts.has(name));
  if (keyword === undefined) return null;
  try {
    const json = base64ToBytes(byteText(texts.get(keyword)!));
    const card: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(json));
    if (typeof card !== "object" || card === null || Array.isArray(card)) return null;
    const spec = (card as { spec?: unknown }).spec;
    const expected = keyword === "yumina" ? undefined : keyword === "ccv3" ? "chara_card_v3" : "chara_card_v2";
    return spec === expected ? json : null;
  } catch {
    return null;
  }
}

function packedSource(fileName: string, card: Uint8Array): { fileName: string; bytes: Uint8Array } {
  const json = isPng(card) ? cardJsonOfPng(card) : null;
  if (!json) return { fileName, bytes: card };
  return { fileName: `${fileName.replace(/\.png$/i, "").slice(0, 250)}.json`, bytes: json };
}

export function bytesToBase64(bytes: Uint8Array): string {
  return btoa(byteText(bytes));
}

export function dataUrlBytes(dataUrl: string): number {
  const payload = dataUrl.slice(dataUrl.indexOf(",") + 1).replace(/=+$/, "");
  return Math.floor((payload.length * 3) / 4);
}

async function drawCover(file: Blob, sides: readonly number[], maxChars: number): Promise<string | null> {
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
    for (const side of sides) {
      const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      for (const quality of COVER_QUALITIES) {
        const cover = canvas.toDataURL("image/jpeg", quality);
        const fits = cover.length <= maxChars && dataUrlBytes(cover) <= MAX_COVER_BYTES;
        if (cover.startsWith("data:image/jpeg") && fits) return cover;
      }
    }
    return null;
  } finally {
    bitmap.close();
  }
}

function shrinkCover(file: Blob): Promise<string | null> {
  return drawCover(file, COVER_SIDES, Number.POSITIVE_INFINITY);
}

function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
}

async function refitCover(cover: string, maxChars: number): Promise<string | null> {
  const type = cover.slice(cover.indexOf(":") + 1, cover.indexOf(";"));
  const image = new Blob([base64ToBytes(cover.slice(cover.indexOf(",") + 1))], { type });
  return drawCover(image, REFIT_COVER_SIDES, maxChars);
}

async function gzipBytes(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream !== "function") return null;
  const packed = new Blob([new Uint8Array(bytes)]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(packed).arrayBuffer());
}

export function requestChars(request: ImportRequest): number {
  return JSON.stringify(request).length;
}

function sizeText(bytes: number): string {
  return `${Math.ceil(bytes / 1024).toLocaleString("ko-KR")}KB`;
}

export async function fitImportRequest(
  payload: ImportPayload,
  tools: ImportFitTools = { compress: gzipBytes, shrinkCover: refitCover },
): Promise<FittedImport> {
  if (requestChars(payload) < MAX_REQUEST_CHARS) return { request: payload, warning: null };
  const card = base64ToBytes(payload.base64);
  const source = packedSource(payload.fileName, card);
  const packed = await tools.compress(source.bytes);
  if (!packed) {
    throw new Error(`이 브라우저는 압축을 지원하지 않아 큰 카드(${sizeText(card.length)})를 보낼 수 없어요. 최신 브라우저에서 가져와 주세요.`);
  }
  const bare: ImportRequest = { fileName: source.fileName, base64: bytesToBase64(packed), packed: "gzip" };
  const bareChars = requestChars(bare);
  if (bareChars >= MAX_REQUEST_CHARS) {
    throw new Error(
      `카드 글이 너무 길어 가져올 수 없습니다. 카드 ${sizeText(card.length)}를 압축해도 ${bareChars.toLocaleString("ko-KR")}자로, 한 번에 보낼 수 있는 ${MAX_REQUEST_CHARS.toLocaleString("ko-KR")}자를 넘어요.`,
    );
  }
  if (payload.cover === undefined) return { request: bare, warning: null };
  const withCover = { ...bare, cover: payload.cover };
  if (requestChars(withCover) < MAX_REQUEST_CHARS) return { request: withCover, warning: null };
  const room = MAX_REQUEST_CHARS - 1 - requestChars({ ...bare, cover: "" });
  const smaller = room > 0 ? await tools.shrinkCover(payload.cover, room) : null;
  if (smaller !== null && requestChars({ ...bare, cover: smaller }) < MAX_REQUEST_CHARS) {
    return { request: { ...bare, cover: smaller }, warning: null };
  }
  return { request: bare, warning: COVER_DROPPED };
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
