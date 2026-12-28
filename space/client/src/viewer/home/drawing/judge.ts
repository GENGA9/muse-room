// @ts-nocheck
export interface AnswerWord {
  word: string;
  accept: readonly string[];
  keys?: readonly (readonly string[])[];
}

const POLITE_ENDING = /(?:입니다|이에요|예요|인가요|이죠|이요|죠|요)$/;
const PARTICLES = "들이|들은|들을|들|이랑|이|가|은|는|을|를|도|의|와|과|랑|에게|에서|에|한테|님|만|위에|부터|까지|처럼";
const ENDINGS = "입니다|이에요|예요|에요|네요|인가요|이죠|이요|죠|요";
const WHOLE_TAIL = new RegExp(`^(?:${PARTICLES})?(?:${ENDINGS})?$`, "u");
const LEADING_PARTICLE = new RegExp(`^(?:${PARTICLES})`, "u");

export function normalizeAnswer(text: string): string {
  return text.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

const tokensOf = (text: string): string[] => text.normalize("NFC").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

function holdsKey(tokens: readonly string[], key: string, siblings: readonly string[]): boolean {
  if (key.length > 1) return tokens.some((token, index) => token.includes(key) || tokens.slice(index).join("").startsWith(key));
  return tokens.some((token) => {
    if (!token.startsWith(key)) return false;
    const rest = token.slice(key.length);
    const afterParticle = rest.replace(LEADING_PARTICLE, "");
    return WHOLE_TAIL.test(rest) || siblings.some((other) => other !== key && (rest.startsWith(other) || afterParticle.startsWith(other)));
  });
}

function heldGroups({ keys = [] }: AnswerWord, text: string): boolean[] {
  const tokens = tokensOf(text);
  const siblings = keys.flat();
  return keys.map((group) => group.some((key) => holdsKey(tokens, key, siblings)));
}

export function isSameAnswer(entry: AnswerWord, text: string): boolean {
  const given = normalizeAnswer(text);
  if (given === "") return false;
  const answers = [entry.word, ...entry.accept].map(normalizeAnswer);
  if (answers.includes(given) || answers.includes(given.replace(POLITE_ENDING, ""))) return true;
  const held = heldGroups(entry, text);
  return held.length > 0 && held.every(Boolean);
}

export function isNearAnswer(entry: AnswerWord, text: string): boolean {
  return !isSameAnswer(entry, text) && heldGroups(entry, text).some(Boolean);
}
