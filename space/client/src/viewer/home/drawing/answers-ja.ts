// @ts-nocheck
import { editsBetween, evenJapanese, japaneseKey, toHiragana } from "./answer-text";
import type { AnswerWord } from "./judge";

const LEAST_KANA = 3;
const SHARED_KANA = 4;
const ONE_SLIP = 7;
const LONG_PHRASE = 6;
const EXTRA_GAP = 4;
const SMALL = "ぁぃぅぇぉっゃゅょゎ";
const LARGE = "あいうえおつやゆよわ";

const hasKanji = (text: string): boolean => /\p{sc=Han}/u.test(text);
const isHiragana = (text: string): boolean => /^[ぁ-ゖー]+$/u.test(text);
const runsOf = (text: string): string[] => evenJapanese(text).match(/\p{sc=Han}+|[ァ-ヶー]+|[ぁ-ゖ]+|[a-z\p{N}]+/gu) ?? [];
const readingOf = ({ word, reading }: AnswerWord): string => japaneseKey(reading ?? word);

const beats = (text: string): number => text.replace(/[ぁぃぅぇぉゃゅょゎ]/gu, "").length;

const loosely = (text: string): string =>
  text.replace(/ー/gu, "").normalize("NFD").replace(/[\u3099\u309a]/gu, "").replace(/[ぁぃぅぇぉっゃゅょゎ]/gu, (letter) => LARGE[SMALL.indexOf(letter)]!);

function holdsKana(given: string, key: string): boolean {
  const length = beats(key);
  if (length > LEAST_KANA) return given.includes(key);
  return length === LEAST_KANA && (given.startsWith(key) || given.endsWith(key));
}

function hasPart(text: string, part: string): boolean {
  const key = japaneseKey(part);
  const given = japaneseKey(text);
  if (!key) return false;
  if (key === given) return true;
  if (hasKanji(part)) return [...evenJapanese(part)].length > 1 ? given.includes(key) : runsOf(text).includes(evenJapanese(part));
  return holdsKana(given, key) || runsOf(text).some((run) => /^[ァ-ヶー]+$/u.test(run) && toHiragana(run) === key);
}

function sharesKanji(left: string, right: string): boolean {
  const pairs = (text: string) => runsOf(text).filter(hasKanji).flatMap((run) => [...run].slice(1).map((letter, index) => [...run][index]! + letter));
  const known = pairs(left);
  return pairs(right).some((pair) => known.includes(pair));
}

function longestShared(left: string, right: string): string {
  let longest = "";
  for (let start = 0; start < left.length; start++) {
    while (start + longest.length < left.length && right.includes(left.slice(start, start + longest.length + 1))) longest = left.slice(start, start + longest.length + 1);
  }
  return longest;
}

export function isSameJapanese(entry: AnswerWord, text: string): boolean {
  const given = japaneseKey(text);
  return given !== "" && (given === japaneseKey(entry.word) || given === readingOf(entry));
}

export function isNearJapanese(entry: AnswerWord, text: string): boolean {
  const given = japaneseKey(text);
  if (!given || isSameJapanese(entry, text)) return false;
  const { word, accept, keys = [] } = entry;
  const reading = readingOf(entry);
  if (accept.some((answer) => japaneseKey(answer) === given)) return true;
  if ([word, reading, ...keys.flat()].some((part) => hasPart(text, part))) return true;
  if (sharesKanji(word, text)) return true;
  if (beats(longestShared(given, reading)) >= Math.max(SHARED_KANA, beats(reading) / 2, beats(given) / 2)) return true;
  if (beats(reading) > LEAST_KANA && loosely(given) === loosely(reading)) return true;
  return Math.min(reading.length, given.length) >= ONE_SLIP && editsBetween(reading, given) === 1;
}

export function mentionsJapanese(text: string, part: string): boolean {
  const said = text.normalize("NFKC");
  const name = part.normalize("NFKC");
  if (isHiragana(name)) return name.length >= LEAST_KANA && said.includes(name);
  return [...name].length > 1 ? said.includes(name) : runsOf(said).includes(name);
}

export const japaneseLetters = (entry: AnswerWord): string => entry.spacedReading?.split(" ").map(japaneseKey).join(" ") ?? readingOf(entry);

const isHintful = (letter: string | undefined): boolean => letter !== undefined && !`${SMALL}んー`.includes(letter);

function extraPlaces(letters: readonly string[]): number[] {
  const places: number[] = [];
  if (letters.length < LONG_PHRASE) return places;
  for (let target = EXTRA_GAP; target < letters.length; target += EXTRA_GAP) {
    const place = [target, target - 1, target + 1].find((index) => isHintful(letters[index]));
    if (place !== undefined) places.push(place);
  }
  return places;
}

function hintOfPhrase(phrase: string): string {
  const letters = [...phrase];
  const shown = new Set([0, ...extraPlaces(letters)]);
  return letters.map((letter, index) => (shown.has(index) ? letter : "_")).join("");
}

export const japaneseHint = (entry: AnswerWord): string => japaneseLetters(entry).split(" ").map(hintOfPhrase).join(" ");
