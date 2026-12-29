// @ts-nocheck
import { isNearJapanese, isSameJapanese, japaneseHint } from "./answers-ja";
import lines from "./drawing-lines-ja.json";
import type { LanguagePack } from "./language-pack";
import { JAPANESE_TEXTS } from "./texts-ja";
import { MY_JAPANESE_PHRASES, MY_JAPANESE_WORDS } from "./words-ja";

const kinds = new Map(MY_JAPANESE_PHRASES.map(({ word, kind }) => [word, kind]));

export const JAPANESE: LanguagePack = {
  language: "ja",
  name: "日本語",
  texts: JAPANESE_TEXTS,
  lines,
  answers: { isSame: isSameJapanese, isNear: isNearJapanese, hintOf: japaneseHint },
  words: { phrases: MY_JAPANESE_PHRASES, words: MY_JAPANESE_WORDS, kindOf: (word) => kinds.get(word) ?? null },
  testWords: [
    { word: "家", reading: "いえ", accept: ["一軒家", "住宅"] },
    { word: "魚", reading: "さかな", accept: ["金魚", "熱帯魚"] },
    { word: "時計", reading: "とけい", accept: ["掛け時計", "腕時計", "目覚まし時計"] },
    { word: "眼鏡", reading: "めがね", accept: ["老眼鏡", "サングラス"] },
    { word: "木", reading: "き", accept: ["大きな木", "樹木"] },
  ],
};
