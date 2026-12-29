// @ts-nocheck
export const LANGUAGES = ["ko", "en", "ja"] as const;
export type Language = (typeof LANGUAGES)[number];

const GAME_OF_ANOTHER_LANGUAGE = /^game-(en|ja)[0-9a-f]{24}$/;

export const languageOfGame = (gameId: string): Language => (GAME_OF_ANOTHER_LANGUAGE.exec(gameId)?.[1] as Language | undefined) ?? "ko";

const LEGACY_HINT_NAMES = { thing: "움직이는 사물", action: "행동", scene: "장면", proverb: "속담", fairytale: "동화" } as const;

export const NEW_HINTS = [
  "동물·식물", "음식", "물건", "사람·직업", "장소·자연", "행동·운동", "몸·상태", "작품·이야기", "속담·표현",
] as const;

export type NewHint = (typeof NEW_HINTS)[number];
export type OldHint = keyof typeof LEGACY_HINT_NAMES;
export type WordHint = OldHint | NewHint;
export type WordLevel = "easy" | "normal" | "hard";

export interface NewWord {
  word: string;
  reading?: string;
  spacedReading?: string;
  hint: NewHint;
  level: WordLevel;
  accept: readonly string[];
  kind?: never;
  keys?: never;
}

export function isNewHint(hint: WordHint): hint is NewHint {
  return NEW_HINTS.some((name) => name === hint);
}

export const HINT_NAMES: Readonly<Record<WordHint, string>> = {
  ...LEGACY_HINT_NAMES,
  "동물·식물": "동물·식물", 음식: "음식", 물건: "물건", "사람·직업": "사람·직업", "장소·자연": "장소·자연",
  "행동·운동": "행동·운동", "몸·상태": "몸·상태", "작품·이야기": "작품·이야기", "속담·표현": "속담·표현",
};
