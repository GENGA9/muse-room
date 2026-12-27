// @ts-nocheck
export interface AnswerWord {
  word: string;
  accept: readonly string[];
}

const POLITE_ENDING = /(?:입니다|이에요|예요|인가요|이죠|이요|죠|요)$/;

export function normalizeAnswer(text: string): string {
  return text.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

export function isSameAnswer({ word, accept }: AnswerWord, text: string): boolean {
  const given = normalizeAnswer(text);
  const answers = [word, ...accept].map(normalizeAnswer);
  return given !== "" && (answers.includes(given) || answers.includes(given.replace(POLITE_ENDING, "")));
}
