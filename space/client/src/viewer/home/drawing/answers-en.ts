// @ts-nocheck
import { editsBetween, englishKey, plainEnglish } from "./answer-text";
import type { AnswerWord } from "./judge";

const SMALL_WORDS: ReadonlySet<string> = new Set([
  "a", "an", "the", "of", "in", "on", "at", "to", "for", "and", "or", "with", "by", "from", "into", "onto", "up", "down", "out", "off", "over", "under",
  "is", "are", "be", "it", "its", "my", "your", "his", "her", "their", "our", "some", "someone", "something", "no", "not", "very", "s", "t",
]);
const ONE_SLIP = 8;
const TWO_SLIPS = 12;
const SWAPPED = 5;

export const englishTokens = (text: string): string[] => plainEnglish(text).replace(/['’‘]/gu, "").split(/[^\p{L}\p{N}]+/u).filter((token) => token !== "");

function formsOf(token: string): string[] {
  const forms = [token];
  if (/ies$/u.test(token) && token.length > 4) forms.push(`${token.slice(0, -3)}y`);
  if (/(?:s|x|z|ch|sh)es$/u.test(token)) forms.push(token.slice(0, -2));
  if (/[^siu]s$/u.test(token)) forms.push(token.slice(0, -1));
  const base = /^(?!.*eed$)(.*[aeiouy].*)(?:ing|ed)$/u.exec(token)?.[1];
  if (base) {
    forms.push(base, `${base}e`);
    if (/([^aeiou])\1$/u.test(base)) forms.push(base.slice(0, -1));
  }
  return forms.filter((form) => form === token || form.length > 2);
}

function isSameToken(left: string, right: string): boolean {
  if (left === right) return true;
  const forms = formsOf(left);
  return formsOf(right).some((form) => forms.includes(form));
}

export function hasPhrase(tokens: readonly string[], phrase: readonly string[]): boolean {
  if (phrase.length === 0) return false;
  return tokens.some((_, start) => phrase.every((token, index) => tokens[start + index] !== undefined && isSameToken(tokens[start + index]!, token)));
}

const withoutDoubles = (word: string): string => word.replace(/(.)\1+/gu, "$1");

function isTypoOf(word: string, given: string): boolean {
  if (word === given || word[0] !== given[0] || Math.min(word.length, given.length) < SWAPPED) return false;
  const edits = editsBetween(word, given);
  if (edits === 1 && word.length === given.length && [...word].sort().join("") === [...given].sort().join("")) return true;
  if (edits === 1 && withoutDoubles(word) === withoutDoubles(given)) return true;
  const shortest = Math.min(word.length, given.length);
  return shortest >= TWO_SLIPS ? edits <= 2 : shortest >= ONE_SLIP && edits <= 1;
}

const contentOf = (tokens: readonly string[]): string[] => tokens.filter((token) => !SMALL_WORDS.has(token) && (token.length > 1 || /\p{N}/u.test(token)));
const joinedPairs = (tokens: readonly string[]): string[] => tokens.slice(1).map((token, index) => tokens[index]! + token);

export function isSameEnglish({ word }: AnswerWord, text: string): boolean {
  const given = englishKey(text);
  return given !== "" && given === englishKey(word);
}

export function isNearEnglish(entry: AnswerWord, text: string): boolean {
  const given = englishKey(text);
  if (!given || isSameEnglish(entry, text)) return false;
  const { word, accept, keys = [] } = entry;
  if (accept.some((answer) => englishKey(answer) === given)) return true;
  const tokens = englishTokens(text);
  if (keys.flat().some((key) => hasPhrase(tokens, englishTokens(key)))) return true;
  const answer = englishTokens(word);
  const parts = contentOf(answer);
  const said = contentOf(tokens);
  if (parts.some((part) => said.some((token) => isSameToken(part, token) || isTypoOf(part, token)))) return true;
  const joined = [...parts, ...joinedPairs(answer), ...keys.flat().filter((key) => key.includes(" ")).map(englishKey)];
  const spoken = [...said, ...joinedPairs(tokens)];
  if (joined.some((part) => part.length >= SWAPPED && spoken.some((token) => isSameToken(part, token)))) return true;
  return isTypoOf(englishKey(word), given);
}

export function englishHint({ word }: AnswerWord): string {
  return word.normalize("NFC").split(/\s+/u).map((part) => {
    const letters = [...part];
    const first = letters.findIndex((letter) => /\p{L}/u.test(letter));
    return letters.map((letter, index) => (index === first ? letter.toUpperCase() : /\p{L}/u.test(letter) ? "_" : letter)).join("");
  }).join(" ");
}

export const englishLetters = ({ word }: AnswerWord): string => word.normalize("NFC").toUpperCase().split(/\s+/u).join(" ");
