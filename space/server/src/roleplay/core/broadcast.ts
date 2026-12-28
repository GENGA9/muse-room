type FieldName = 'victim' | 'killer' | 'cause' | 'points' | 'survivors' | 'day';

export interface MarkedKill {
  victims: string[];
  killer: string | null;
  cause: string | null;
  gained: number | null;
  score: number | null;
  day: number | null;
}

interface MarkedBlock {
  start: number;
  end: number;
  lead: string;
  kills: MarkedKill[];
}

interface StoryLine {
  segment: number;
  text: string;
}

const MARKER = /[[【［]\s{0,4}(?:kill\s{1,4}broadcast|킬\s{0,4}방송)\s{0,4}[\]】］][*_~]{0,3}/iu;
const MARKER_DECORATION = /[*_~#>\s]{1,12}$/u;
const LABELS: Record<FieldName, string> = {
  victim: 'victim|피해자|사망자|희생자',
  killer: 'killer|살해자|가해자|킬러',
  cause: 'cause of death|cause|method|사망 원인|사인|원인',
  points: 'kp change|kp 변동|kp 변화|kp',
  survivors: 'survivors|생존자',
  day: 'day|일차',
};
const FIELD_NAMES = Object.keys(LABELS) as FieldName[];
const FIELD = new RegExp(
  `(?:^|[\\s/|·,;])[*_>-]*(?:${FIELD_NAMES.map(name => `(${LABELS[name]})`).join('|')})[*_]*\\s*[:：]`, 'giu',
);
const DECORATION_ONLY = /^[\s*_~#>=─━―—-]*$/u;
const LEADING_DECORATION = /^[\s*_~#>─━―—-]+/u;
const NAME_SEPARATOR = /\s*[,，、;；]\s*|\s+(?:및|and)\s+/iu;

function fieldText(raw: string): string {
  return raw.replace(/[*_~]{2,}/g, '').trim().replace(/^\[(.*)\]$/u, '$1').replace(/[\s/|·,;]+$/u, '').trim();
}

function fieldsIn(line: string): { name: FieldName; text: string }[] | null {
  const text = line.replace(LEADING_DECORATION, '');
  const found = [...text.matchAll(FIELD)];
  if (!found.length || found[0]!.index !== 0) return null;
  return found.map((match, index) => {
    const name = FIELD_NAMES[match.slice(1).findIndex(Boolean)]!;
    return { name, text: fieldText(text.slice(match.index + match[0].length, found[index + 1]?.index)) };
  });
}

function smallCount(match: RegExpMatchArray | null): number | null {
  return match ? Number(match[1]) : null;
}

function killFrom(fields: ReadonlyMap<FieldName, string>): MarkedKill {
  const points = fields.get('points') ?? '';
  return {
    victims: (fields.get('victim') ?? '').split(NAME_SEPARATOR).map(fieldText).filter(Boolean),
    killer: fields.get('killer') || null,
    cause: fields.get('cause') || null,
    gained: smallCount(points.match(/[+＋]\s*(\d{1,3})(?![\d,.])/u)),
    score: smallCount(points.match(/(?:누적|합계|총|total|cumulative)\s*:?\s*(\d{1,3})(?![\d,.])/iu)),
    day: smallCount((fields.get('day') ?? '').match(/^(\d{1,3})(?!\d)/u)),
  };
}

function blockAt(lines: readonly StoryLine[], start: number): MarkedBlock | null {
  const opening = lines[start]!.text;
  const marker = MARKER.exec(opening);
  if (!marker) return null;
  const rest = opening.slice(marker.index + marker[0].length);
  const kills: MarkedKill[] = [];
  let fields = new Map<FieldName, string>();
  const take = (found: readonly { name: FieldName; text: string }[]) => {
    for (const { name, text } of found) {
      if (name === 'victim' && fields.has('victim')) {
        kills.push(killFrom(fields));
        fields = new Map();
      }
      if (!fields.has(name)) fields.set(name, text);
    }
  };
  if (!DECORATION_ONLY.test(rest)) {
    const found = fieldsIn(rest);
    if (!found) return null;
    take(found);
  }
  let end = start + 1;
  for (let at = end; at < lines.length; at++) {
    const { text } = lines[at]!;
    if (DECORATION_ONLY.test(text)) continue;
    const found = MARKER.test(text) ? null : fieldsIn(text);
    if (!found) break;
    take(found);
    end = at + 1;
  }
  if (fields.has('victim')) kills.push(killFrom(fields));
  return kills.length ? { start, end, lead: opening.slice(0, marker.index).replace(MARKER_DECORATION, ''), kills } : null;
}

export function readBroadcasts(
  texts: readonly string[],
  isKnown: (name: string) => boolean,
): { kills: MarkedKill[]; texts: string[] } {
  if (!texts.some(text => MARKER.test(text))) return { kills: [], texts: [...texts] };
  const lines = texts.flatMap((text, segment) => text.split(/\r?\n/u).map((line): StoryLine => ({ segment, text: line })));
  const kills: MarkedKill[] = [];
  const kept: StoryLine[] = [];
  for (let at = 0; at < lines.length;) {
    const block = blockAt(lines, at);
    const marked = block?.kills.flatMap(kill => kill.victims) ?? [];
    if (!block || !marked.length) {
      kept.push(lines[at]!);
      at += 1;
      continue;
    }
    for (const kill of block.kills) {
      const victims = kill.victims.filter(isKnown);
      if (victims.length) kills.push({ ...kill, victims });
    }
    if (marked.every(isKnown)) kept.push({ segment: lines[at]!.segment, text: block.lead });
    else kept.push(...lines.slice(block.start, block.end));
    at = block.end;
  }
  return {
    kills,
    texts: texts.map((_, segment) => kept.filter(line => line.segment === segment).map(line => line.text)
      .join('\n').replace(/\n{3,}/g, '\n\n').trim()),
  };
}

const ANY_MARKER = /[[【［]\s{0,4}(?:kill\s{1,4}broadcast|킬\s{0,4}방송)\s{0,4}[\]】］]/giu;
const BARE_MARKER = /^([\s*_~#>=─━―—-]{0,12})kill\s{1,4}broadcast(?=[\s*_~#=─━―—:!-]{0,12}$)/iu;
const STATUS_LINE = /([[【［])\s{0,4}day\s{1,4}(\d{1,4})\s{0,4}(\|[^\]】］\n]{0,120})([\]】］])/giu;
const READABLE_LABELS: Readonly<Record<string, string>> = {
  victim: '피해자', victims: '피해자', killer: '살해자', killers: '살해자', 'kp change': 'KP 변동',
  'cause of death': '사인', cause: '사인', method: '사인', survivors: '생존자',
};
const TIMES_OF_DAY: Readonly<Record<string, string>> = {
  dawn: '새벽', morning: '아침', noon: '정오', afternoon: '오후', evening: '저녁', night: '밤',
};
const ENGLISH_LABEL = /(^|[\s/|·,;>])([*_>-]{0,8})(victims?|killers?|kp change|cause of death|cause|method|survivors)([*_]{0,4}\s{0,4}[:：])/giu;
const LEADING_LABEL = /^(?:킬 방송)?[\s*_~#>:─━―—-]{0,24}(?:(victims?|killers?|kp change|survivors(?=[*_\s:：]{1,8}\d{1,4}\s{0,4}(?:→|->|\/)))|cause of death|cause|method|survivors)[*_]{0,4}\s{0,4}[:：]/iu;
const RUNNING_TOTAL = /\b(?:total|cumulative)\s{0,4}[:：]?\s{0,4}(?=\d)/giu;

function readableStatus(line: string): string {
  return line.replace(STATUS_LINE, (_, open: string, day: string, rest: string, close: string) => {
    const words = rest.replace(/survivors\s{0,4}[:：]\s{0,4}/giu, '생존자 ').replace(/\bkp\s{0,4}[:：]\s{0,4}/giu, 'KP ')
      .replace(/\b(?:dawn|morning|noon|afternoon|evening|night)\b/giu, word => TIMES_OF_DAY[word.toLowerCase()] ?? word);
    return `${open}${day}일차 ${words}${close}`;
  });
}

const readableMarker = (line: string): string => readableStatus(line).replace(ANY_MARKER, '킬 방송').replace(BARE_MARKER, '$1킬 방송');

export function readableBroadcasts(texts: readonly string[]): string[] {
  const split = texts.map(text => text.split('\n').map(line => ({ line, marked: readableMarker(line) })));
  const isBroadcast = split.flat().some(({ line, marked }) => marked.includes('킬 방송') && marked !== line || LEADING_LABEL.exec(marked)?.[1]);
  if (!isBroadcast) return split.map(lines => lines.map(({ marked }) => marked).join('\n'));
  return split.map(lines => lines.map(({ marked }) => {
    if (!LEADING_LABEL.test(marked)) return marked;
    return marked
      .replace(ENGLISH_LABEL, (_, before: string, opening: string, label: string, end: string) =>
        `${before}${opening}${READABLE_LABELS[label.toLowerCase()] ?? label}${end}`)
      .replace(RUNNING_TOTAL, '누적 ');
  }).join('\n'));
}

export function spokenPart(text: string): string | null {
  const lines = text.split(/\r?\n/u);
  const isMark = (line: string) => readableMarker(line) !== line || Boolean(LEADING_LABEL.exec(line)?.[1]);
  if (!lines.some(isMark)) return text;
  return lines.filter(line => !isMark(line) && !fieldsIn(line)).join('\n').trim() || null;
}
