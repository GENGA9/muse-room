// @ts-nocheck
import { initialsOf } from "./initials";
import { isNearAnswer, isSameAnswer, type AnswerWord } from "./judge";
import { KOREAN_WORDS, type WordPool } from "./my-words";
import { KOREAN_LINES, type Lines } from "./talk";
import { TEST_PICTURES } from "./test-pictures";
import { KOREAN_TEXTS, type Texts } from "./texts";
import type { Language } from "./word-hints";

export interface AnswerRules {
  isSame(entry: AnswerWord, text: string): boolean;
  isNear(entry: AnswerWord, text: string): boolean;
  hintOf(entry: AnswerWord): string;
}

export interface LanguagePack {
  language: Language;
  name: string;
  texts: Texts;
  lines: Lines;
  answers: AnswerRules;
  words: WordPool;
  testWords: readonly AnswerWord[];
}

export const KOREAN: LanguagePack = {
  language: "ko",
  name: "한국어",
  texts: KOREAN_TEXTS,
  lines: KOREAN_LINES,
  answers: { isSame: isSameAnswer, isNear: isNearAnswer, hintOf: ({ word }) => initialsOf(word) },
  words: KOREAN_WORDS,
  testWords: TEST_PICTURES,
};
