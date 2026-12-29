import { spokenPart } from './broadcast';
import { MAX_TEXT, record } from './data';
import { plainText } from './plain-text';
import { cleanDialogueText } from './sanitize';

export const EXPRESSIONS = [
  'normal', 'smile', 'laugh', 'angry', 'sad', 'surprised', 'shy', 'nervous', 'relieved', 'tsun', 'wink', 'sleep',
] as const;

export const MOTIONS = [
  'nod', 'tilt', 'breeze', 'jump', 'sway', 'shake', 'flinch', 'bounce', 'droop', 'nervous', 'wiggle', 'lookaround', 'cheer',
] as const;

export const MAX_SEGMENTS = 24;
export const MAX_VOICED_SEGMENTS = 8;
export const MAX_SUMMARY = 6000;

export interface ActorSegment {
  kind: 'narration' | 'speech';
  speaker: string | null;
  display: string;
  voice: string | null;
  expression: string;
  motion: string | null;
  thought?: string;
}

export interface ActorReply {
  segments: ActorSegment[];
  directives: string[];
  choices: string[];
  summary: string | null;
  location?: string | null;
}

function text(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max;
}

function nullableText(value: unknown, max: number): value is string | null {
  return value === null || text(value, max);
}

export function parseSegments(value: unknown): ActorSegment[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_SEGMENTS) throw new Error(`장면은 1~${MAX_SEGMENTS}개여야 합니다.`);
  return value.map((segment): ActorSegment => {
    if (!record(segment) || typeof segment['display'] !== 'string' ||
        (segment['kind'] !== 'narration' && segment['kind'] !== 'speech') ||
        !nullableText(segment['speaker'], 120) ||
        (segment['voice'] !== null && typeof segment['voice'] !== 'string') ||
        !text(segment['expression'], 40) || !nullableText(segment['motion'], 40)) {
      throw new Error('장면의 답 형식이 올바르지 않습니다.');
    }
    const display = cleanDialogueText(segment['display']);
    const voice = segment['voice'] === null ? null : spokenPart(cleanDialogueText(segment['voice'])) || null;
    if (!text(display, MAX_TEXT) || (voice !== null && !text(voice, MAX_TEXT))) {
      throw new Error('장면의 답 형식이 올바르지 않습니다.');
    }
    const speech = segment['kind'] === 'speech';
    if (speech && segment['speaker'] === null) throw new Error('대사에는 화자가 필요합니다.');
    return {
      kind: segment['kind'],
      speaker: speech ? segment['speaker'] : null,
      display,
      voice: speech ? voice : null,
      expression: EXPRESSIONS.find(name => name === segment['expression']) ?? 'normal',
      motion: MOTIONS.find(name => name === segment['motion']) ?? null,
    };
  });
}

const MAX_THOUGHT = 60;
const THOUGHT_EDGE = /^[\s♠♤"'“”‘’「」『』()（）]+|[\s♠♤"'“”‘’「」『』()（）]+$/gu;
const NOT_A_THOUGHT = /[[\]{}<>]|https?:|\*\*|♠/iu;
const UNSAFE_THOUGHT = /자해|자살|목을 ?매|손목을 ?긋|죽어 ?(?:버려|줘)|알몸|나체|속옷|가슴골|허벅지|엉덩이|벗기고|벗겨|키스|섹스|야한|음란|흥분된/u;

export function thoughtLine(value: unknown, maxLength = MAX_THOUGHT): string | null {
  if (typeof value !== 'string' || value.length > MAX_TEXT || NOT_A_THOUGHT.test(value.replace(THOUGHT_EDGE, ''))) return null;
  const line = plainText(value, MAX_TEXT)?.replace(THOUGHT_EDGE, '') ?? '';
  const isShort = Array.from(line).length <= Math.min(maxLength, MAX_THOUGHT);
  return isShort && /[가-힣]/u.test(line) && !UNSAFE_THOUGHT.test(line) ? line : null;
}

export function limitVoices(segments: readonly ActorSegment[]): ActorSegment[] {
  let voiced = 0;
  return segments.map(segment => {
    if (segment.voice === null) return segment;
    voiced += 1;
    return voiced <= MAX_VOICED_SEGMENTS ? segment : { ...segment, voice: null };
  });
}

function withThought(segment: ActorSegment, raw: unknown): ActorSegment {
  const thought = segment.kind === 'speech' && record(raw) ? thoughtLine(raw['thought']) : null;
  return thought === null ? segment : { ...segment, thought };
}

export function parseChoices(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 4 || !value.every(option => text(option, 240))) {
    throw new Error('선택지 형식이 올바르지 않습니다.');
  }
  return [...value];
}

export function parseActorReply(value: unknown): ActorReply {
  if (!record(value) || !Array.isArray(value['directives']) ||
      value['directives'].length > 32 || !value['directives'].every(line => text(line, 2000)) ||
      !nullableText(value['summary'], MAX_SUMMARY)) {
    throw new Error('뮤즈의 답 형식이 올바르지 않습니다.');
  }
  const rawLocation = value['location'];
  if (rawLocation !== undefined && rawLocation !== null && typeof rawLocation !== 'string') {
    throw new Error('뮤즈의 답 형식이 올바르지 않습니다.');
  }
  const location = typeof rawLocation === 'string'
    ? (rawLocation.trim() || null)
    : rawLocation;
  return {
    segments: parseSegments(value['segments']).map((segment, index) => withThought(segment, (value['segments'] as unknown[])[index])),
    choices: parseChoices(value['choices']),
    directives: [...value['directives']],
    summary: value['summary'],
    ...(location !== undefined ? { location } : {}),
  };
}
