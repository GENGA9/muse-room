import { MAX_TEXT, record } from './data';
import { cleanDialogueText } from './sanitize';

export const EXPRESSIONS = [
  'normal', 'smile', 'laugh', 'angry', 'sad', 'surprised', 'shy', 'nervous', 'relieved', 'tsun', 'wink', 'sleep',
] as const;

export const MOTIONS = [
  'nod', 'tilt', 'breeze', 'jump', 'sway', 'shake', 'flinch', 'bounce', 'droop', 'nervous', 'wiggle', 'lookaround', 'cheer',
] as const;

export interface ActorSegment {
  kind: 'narration' | 'speech';
  speaker: string | null;
  display: string;
  voice: string | null;
  expression: string;
  motion: string | null;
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
  if (!Array.isArray(value) || value.length < 1 || value.length > 8) throw new Error('장면은 1~8개여야 합니다.');
  return value.map((segment): ActorSegment => {
    if (!record(segment) || typeof segment['display'] !== 'string' ||
        (segment['kind'] !== 'narration' && segment['kind'] !== 'speech') ||
        !nullableText(segment['speaker'], 120) ||
        (segment['voice'] !== null && typeof segment['voice'] !== 'string') ||
        !text(segment['expression'], 40) || !nullableText(segment['motion'], 40)) {
      throw new Error('장면의 답 형식이 올바르지 않습니다.');
    }
    const display = cleanDialogueText(segment['display']);
    const voice = segment['voice'] === null ? null : cleanDialogueText(segment['voice']) || null;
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

export function parseChoices(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 4 || !value.every(option => text(option, 240))) {
    throw new Error('선택지 형식이 올바르지 않습니다.');
  }
  return [...value];
}

export function parseActorReply(value: unknown): ActorReply {
  if (!record(value) || !Array.isArray(value['directives']) ||
      value['directives'].length > 32 || !value['directives'].every(line => text(line, 2000)) ||
      !nullableText(value['summary'], MAX_TEXT)) {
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
    segments: parseSegments(value['segments']),
    choices: parseChoices(value['choices']),
    directives: [...value['directives']],
    summary: value['summary'],
    ...(location !== undefined ? { location } : {}),
  };
}
