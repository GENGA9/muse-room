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

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let crc = index;
  for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  return crc;
});

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ (CRC_TABLE[(crc ^ byte) & 255] ?? 0);
  return (crc ^ 0xffffffff) >>> 0;
}

interface HuffmanCode {
  counts: Uint16Array;
  symbols: Uint16Array;
}

const DAMAGED_GZIP = '압축된 카드가 손상되어 풀 수 없습니다.';
const OVERSIZED_GZIP = '압축을 푼 카드가 2MiB를 넘습니다.';
const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DISTANCE_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DISTANCE_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CODE_LENGTH_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

function damaged(): Error {
  return new Error(DAMAGED_GZIP);
}

function huffmanCode(lengths: ArrayLike<number>): HuffmanCode {
  const counts = new Uint16Array(16);
  for (let symbol = 0; symbol < lengths.length; symbol++) counts[lengths[symbol]!]!++;
  counts[0] = 0;
  const offsets = new Uint16Array(16);
  let unused = 1;
  for (let size = 1; size < 16; size++) {
    unused = unused * 2 - counts[size]!;
    if (unused < 0) throw damaged();
    if (size < 15) offsets[size + 1] = offsets[size]! + counts[size]!;
  }
  const symbols = new Uint16Array(lengths.length);
  for (let symbol = 0; symbol < lengths.length; symbol++) {
    const size = lengths[symbol]!;
    if (size) symbols[offsets[size]!++] = symbol;
  }
  return { counts, symbols };
}

function inflate(input: Uint8Array, maxBytes: number): { bytes: Uint8Array; used: number } {
  const output = new Uint8Array(maxBytes);
  let written = 0;
  let at = 0;
  let buffer = 0;
  let buffered = 0;

  const bits = (count: number): number => {
    while (buffered < count) {
      if (at >= input.length) throw damaged();
      buffer |= input[at++]! << buffered;
      buffered += 8;
    }
    const value = buffer & ((1 << count) - 1);
    buffer >>>= count;
    buffered -= count;
    return value;
  };
  const decode = ({ counts, symbols }: HuffmanCode): number => {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let size = 1; size < 16; size++) {
      code |= bits(1);
      const count = counts[size]!;
      if (code - first < count) return symbols[index + code - first]!;
      index += count;
      first = (first + count) << 1;
      code <<= 1;
    }
    throw damaged();
  };
  const reserve = (count: number): void => {
    if (written + count > maxBytes) throw new Error(OVERSIZED_GZIP);
  };
  const storedBlock = (): void => {
    buffer = 0;
    buffered = 0;
    const length = bits(16);
    if ((bits(16) ^ 0xffff) !== length || at + length > input.length) throw damaged();
    reserve(length);
    output.set(input.subarray(at, at + length), written);
    at += length;
    written += length;
  };
  const fixedCodes = (): [HuffmanCode, HuffmanCode] => [
    huffmanCode(Array.from({ length: 288 }, (_, symbol) => (symbol < 144 ? 8 : symbol < 256 ? 9 : symbol < 280 ? 7 : 8))),
    huffmanCode(new Array<number>(30).fill(5)),
  ];
  const dynamicCodes = (): [HuffmanCode, HuffmanCode] => {
    const literalCount = bits(5) + 257;
    const distanceCount = bits(5) + 1;
    const orderCount = bits(4) + 4;
    const orderLengths = new Uint8Array(19);
    for (let index = 0; index < orderCount; index++) orderLengths[CODE_LENGTH_ORDER[index]!] = bits(3);
    const orderCode = huffmanCode(orderLengths);
    const lengths = new Uint8Array(literalCount + distanceCount);
    for (let index = 0; index < lengths.length;) {
      const symbol = decode(orderCode);
      if (symbol < 16) {
        lengths[index++] = symbol;
        continue;
      }
      if (symbol === 16 && index === 0) throw damaged();
      const value = symbol === 16 ? lengths[index - 1]! : 0;
      const repeat = symbol === 16 ? bits(2) + 3 : symbol === 17 ? bits(3) + 3 : bits(7) + 11;
      if (index + repeat > lengths.length) throw damaged();
      lengths.fill(value, index, index + repeat);
      index += repeat;
    }
    return [huffmanCode(lengths.subarray(0, literalCount)), huffmanCode(lengths.subarray(literalCount))];
  };
  const codedBlock = ([literals, distances]: [HuffmanCode, HuffmanCode]): void => {
    for (let symbol = decode(literals); symbol !== 256; symbol = decode(literals)) {
      if (symbol < 256) {
        reserve(1);
        output[written++] = symbol;
        continue;
      }
      const lengthIndex = symbol - 257;
      if (lengthIndex >= LENGTH_BASE.length) throw damaged();
      const length = LENGTH_BASE[lengthIndex]! + bits(LENGTH_EXTRA[lengthIndex]!);
      const distanceIndex = decode(distances);
      if (distanceIndex >= DISTANCE_BASE.length) throw damaged();
      const distance = DISTANCE_BASE[distanceIndex]! + bits(DISTANCE_EXTRA[distanceIndex]!);
      if (distance > written) throw damaged();
      reserve(length);
      for (let step = 0; step < length; step++, written++) output[written] = output[written - distance]!;
    }
  };

  for (let last = false; !last;) {
    last = bits(1) === 1;
    const kind = bits(2);
    if (kind === 0) storedBlock();
    else if (kind === 1) codedBlock(fixedCodes());
    else if (kind === 2) codedBlock(dynamicCodes());
    else throw damaged();
  }
  return { bytes: output.slice(0, written), used: at };
}

export function gunzip(input: Uint8Array, maxBytes: number): Uint8Array {
  const flags = input[3] ?? 0;
  if (input.length < 18 || input[0] !== 0x1f || input[1] !== 0x8b || input[2] !== 8 || (flags & 0xe0) !== 0) throw damaged();
  let start = 10;
  if (flags & 4) start += 2 + input[start]! + (input[start + 1]! << 8);
  for (const named of [8, 16]) {
    if (!(flags & named)) continue;
    const end = input.indexOf(0, start);
    if (end < 0) throw damaged();
    start = end + 1;
  }
  if (flags & 2) start += 2;
  const { bytes, used } = inflate(input.subarray(start), maxBytes);
  const trailer = start + used;
  if (trailer + 8 !== input.length) throw damaged();
  const view = new DataView(input.buffer, input.byteOffset + trailer, 8);
  if (view.getUint32(0, true) !== crc32(bytes) || view.getUint32(4, true) !== bytes.length) throw damaged();
  return bytes;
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
