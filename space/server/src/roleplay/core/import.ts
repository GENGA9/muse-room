import { MAX_COVER_BYTES, MAX_IMPORT_BYTES, parseJson, record, safeCover } from './data';
import { makeEntry, validateWorld } from './world';
import type { RoleplayWorld } from './world';

const PNG_HEADER = [137, 80, 78, 71, 13, 10, 26, 10];
const decoder = new TextDecoder('utf-8', { fatal: true });
const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let crc = index;
  for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  return crc;
});

function byteText(bytes: Uint8Array): string {
  return Array.from(bytes, byte => String.fromCharCode(byte)).join('');
}

function decodedBase64(base64: string): Uint8Array {
  if (base64.length > Math.ceil(MAX_IMPORT_BYTES / 3) * 4 + 4096) throw new Error('가져올 파일이 2MiB를 넘습니다.');
  const encoded = base64.replace(/[ \t\n\r]/g, '');
  if (!encoded || encoded.length % 4 === 1 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    throw new Error('Base64 형식이 올바르지 않습니다.');
  }
  const decoded = atob(encoded);
  if (decoded.length > MAX_IMPORT_BYTES) throw new Error('가져올 파일이 2MiB를 넘습니다.');
  return Uint8Array.from(decoded, character => character.charCodeAt(0));
}

function pngCard(bytes: Uint8Array): { kind: 'yumina' | 'chara'; data: Record<string, unknown> } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const metadata = new Map<string, string>();
  let offset = PNG_HEADER.length;
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset);
    const dataStart = offset + 8;
    const end = dataStart + length;
    if (end + 4 > bytes.length) break;
    const type = byteText(bytes.subarray(offset + 4, dataStart));
    let crc = 0xffffffff;
    for (const byte of bytes.subarray(offset + 4, end)) crc = (crc >>> 8) ^ (crcTable[(crc ^ byte) & 255] ?? 0);
    if (((crc ^ 0xffffffff) >>> 0) !== view.getUint32(end)) throw new Error('PNG 청크가 손상되었습니다.');
    if (offset === PNG_HEADER.length && (type !== 'IHDR' || length !== 13 ||
        view.getUint32(dataStart) === 0 || view.getUint32(dataStart + 4) === 0)) break;
    if (type === 'tEXt') {
      const part = bytes.subarray(dataStart, end);
      const zero = part.indexOf(0);
      if (zero >= 4 && zero <= 6) {
        const keyword = byteText(part.subarray(0, zero));
        if (keyword === 'yumina' || keyword === 'ccv3' || keyword === 'chara') {
          if (metadata.has(keyword)) throw new Error('PNG에 같은 카드 메타데이터가 중복됩니다.');
          metadata.set(keyword, decoder.decode(part.subarray(zero + 1)));
        }
      }
    }
    if (type === 'IEND') {
      if (length !== 0 || end + 4 !== bytes.length) break;
      const yumina = metadata.get('yumina');
      if (yumina !== undefined) {
        const card = parseJson(decoder.decode(decodedBase64(yumina)));
        if (!record(card)) throw new Error('세계 파일에는 JSON 객체가 필요합니다.');
        return { kind: 'yumina', data: card };
      }
      const v3 = metadata.get('ccv3');
      const v2 = metadata.get('chara');
      const payload = v3 ?? v2;
      if (payload === undefined) throw new Error('PNG에 캐릭터 카드가 없습니다.');
      const card = parseJson(decoder.decode(decodedBase64(payload)));
      if (!record(card) || card['spec'] !== (v3 === undefined ? 'chara_card_v2' : 'chara_card_v3')) {
        throw new Error('PNG 카드 버전이 메타데이터 이름과 일치하지 않습니다.');
      }
      return { kind: 'chara', data: card };
    }
    offset = end + 4;
  }
  throw new Error('PNG 파일 구조가 올바르지 않습니다.');
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function literalKeys(value: unknown): string[] {
  return strings(value).filter(key => key.length <= 160 && !/^\s*\/.+\/[a-z]*\s*$/i.test(key)).slice(0, 80);
}

function characterCard(card: Record<string, unknown>, id: string): RoleplayWorld {
  const data = card['data'];
  if (!record(data) || typeof data['name'] !== 'string' || !data['name'].trim() ||
      !['description', 'personality', 'scenario', 'first_mes', 'mes_example'].every(
        key => data[key] === undefined || typeof data[key] === 'string')) {
    throw new Error('캐릭터 카드의 이름 또는 본문 형식이 올바르지 않습니다.');
  }
  const profile = makeEntry('character', data['name'], 'character', [
    data['name'], text(data['description']), text(data['personality']),
  ].filter(Boolean).join('\n'));
  const entries = [profile];
  for (const [field, role, name] of [
    ['scenario', 'scenario', '배경'], ['system_prompt', 'style', '연기 참고'],
    ['post_history_instructions', 'style', '후반부 연기 참고'], ['mes_example', 'example', '대화 예시'],
  ] as const) {
    const content = text(data[field]);
    if (content.trim()) entries.push(makeEntry(field, name, role, content));
  }
  const greetings = [text(data['first_mes']), ...strings(data['alternate_greetings'])].filter(item => item.trim()).slice(0, 30);
  greetings.forEach((content, index) => entries.push(makeEntry(`opening-${index + 1}`, `시작 ${index + 1}`, 'greeting', content, {
    position: index,
  })));
  const book = record(data['character_book']) ? data['character_book'] : null;
  const lore = Array.isArray(book?.['entries']) ? book['entries'].slice(0, 300) : [];
  for (const [index, entry] of lore.entries()) {
    if (!record(entry) || entry['enabled'] === false || typeof entry['content'] !== 'string') continue;
    const keys = entry['use_regex'] === true ? [] : literalKeys(entry['keys']);
    const secondary = entry['selective'] === true && entry['use_regex'] !== true ? literalKeys(entry['secondary_keys']) : [];
    if (!keys.length && entry['constant'] !== true) continue;
    entries.push(makeEntry(`lore-${index + 1}`, text(entry['name']) || `로어 ${index + 1}`, 'lore', entry['content'], {
      keywords: keys, alwaysSend: entry['constant'] === true,
      position: typeof entry['insertion_order'] === 'number' ? entry['insertion_order'] : index,
      secondaryKeywords: secondary, secondaryKeywordLogic: 'AND_ANY',
    }));
  }
  const settings = typeof book?.['scan_depth'] === 'number' && Number.isSafeInteger(book['scan_depth']) && book['scan_depth'] > 0
    ? { lorebookScanDepth: Math.min(book['scan_depth'], 8) } : {};
  return validateWorld({
    id, name: data['name'], description: text(data['description']), author: text(data['creator']), entries, settings,
  }, { tags: strings(data['tags']) });
}

export function importWorld(input: { fileName: string; base64: string; cover?: string }, worldId: string): RoleplayWorld {
  const world = readWorld(input, worldId);
  if (input.cover === undefined) return world;
  const cover = safeCover(input.cover);
  if (cover === null) {
    throw new Error(`표지는 ${MAX_COVER_BYTES / 1024}KB 이하의 PNG·JPEG·WebP·GIF 그림만 쓸 수 있습니다.`);
  }
  return { ...world, cover };
}

function readYuminaWorld(json: Record<string, unknown>, worldId: string): RoleplayWorld {
  const world = json['worldDefinition'] ?? json['world'] ?? json['definition'] ?? json;
  if (!record(world)) throw new Error('세계 정보를 읽을 수 없습니다.');
  return validateWorld({ ...world, id: worldId }, { tags: strings(json['tags'] ?? world['customTags']) });
}

function readWorld(input: { fileName: string; base64: string }, worldId: string): RoleplayWorld {
  const bytes = decodedBase64(input.base64);
  const isPng = PNG_HEADER.every((byte, index) => bytes[index] === byte);
  if (/\.png$/i.test(input.fileName) && !isPng) throw new Error('PNG 서명이 올바르지 않습니다.');
  if (isPng) {
    const extracted = pngCard(bytes);
    return extracted.kind === 'yumina' ? readYuminaWorld(extracted.data, worldId) : characterCard(extracted.data, worldId);
  }
  const json = parseJson(decoder.decode(bytes));
  if (!record(json)) throw new Error('세계 파일에는 JSON 객체가 필요합니다.');
  if (json['spec'] === 'chara_card_v2' || json['spec'] === 'chara_card_v3') return characterCard(json, worldId);
  if (json['spec'] !== undefined) throw new Error('지원하는 캐릭터 카드 버전이 아닙니다.');
  return readYuminaWorld(json, worldId);
}
