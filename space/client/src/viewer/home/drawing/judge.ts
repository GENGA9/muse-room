// @ts-nocheck
export interface AnswerWord {
  word: string;
  reading?: string;
  spacedReading?: string;
  accept: readonly string[];
  keys?: readonly (readonly string[])[];
}

export function normalizeAnswer(text: string): string {
  return text.toLowerCase().replace(/[\p{White_Space}\p{P}]/gu, "").normalize("NFC");
}

export function isSameAnswer(entry: AnswerWord, text: string): boolean {
  const given = normalizeAnswer(text);
  return given !== "" && given === normalizeAnswer(entry.word);
}

export function isNearAnswer({ word, accept, keys = [] }: AnswerWord, text: string): boolean {
  const given = normalizeAnswer(text);
  const exact = normalizeAnswer(word);
  if (!given || given === exact) return false;
  if (accept.some((answer) => normalizeAnswer(answer) === given)) return true;
  if (keys.flat().map(normalizeAnswer).some((key) => key !== "" && given.includes(key))) return true;
  const letters = [...exact];
  return letters.slice(1).some((letter, index) => given.includes(letters[index]! + letter));
}
