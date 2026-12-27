import { cleanDialogueText } from './sanitize';

const ANY_TAG = /<\/?[a-z!?][^>]*(?:>|$)/giu;
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu;

function looksLikeJson(text: string): boolean {
  if (!/^[[{"]/.test(text)) return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return /^(?:\[\s*)?\{\s*"|^\[\s*"/.test(text);
  }
}

export function plainText(value: unknown, maxLength: number): string | null {
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : null;
  if (typeof value !== 'string') return null;
  const text = cleanDialogueText(value).replace(ANY_TAG, ' ').replace(INVISIBLE, ' ').replace(/\s+/gu, ' ').trim();
  if (!text || looksLikeJson(text)) return null;
  const letters = Array.from(text);
  return letters.length <= maxLength ? text : `${letters.slice(0, maxLength - 1).join('').trimEnd()}…`;
}

export function wholeNumber(value: unknown, min: number, max: number): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : null;
}
