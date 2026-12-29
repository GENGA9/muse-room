// @ts-nocheck
import { englishHint, isNearEnglish, isSameEnglish } from "./answers-en";
import lines from "./drawing-lines-en.json";
import type { LanguagePack } from "./language-pack";
import { ENGLISH_TEXTS } from "./texts-en";
import { MY_ENGLISH_PHRASES, MY_ENGLISH_WORDS } from "./words-en";

const kinds = new Map(MY_ENGLISH_PHRASES.map(({ word, kind }) => [word, kind]));

export const ENGLISH: LanguagePack = {
  language: "en",
  name: "English",
  texts: ENGLISH_TEXTS,
  lines,
  answers: { isSame: isSameEnglish, isNear: isNearEnglish, hintOf: englishHint },
  words: { phrases: MY_ENGLISH_PHRASES, words: MY_ENGLISH_WORDS, kindOf: (word) => kinds.get(word) ?? null },
  testWords: [
    { word: "house", accept: ["home", "cottage", "hut"] },
    { word: "fish", accept: ["goldfish"] },
    { word: "clock", accept: ["watch", "wall clock", "alarm clock"] },
    { word: "glasses", accept: ["eyeglasses", "spectacles", "sunglasses"] },
    { word: "tree", accept: ["big tree"] },
  ],
};
