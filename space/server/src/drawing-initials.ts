const INITIALS = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";
const FIRST_SYLLABLE = "가".charCodeAt(0);
const LAST_SYLLABLE = "힣".charCodeAt(0);
const SYLLABLES_PER_INITIAL = 588;

function initialOf(letter: string): string {
  const code = letter.charCodeAt(0);
  if (code < FIRST_SYLLABLE || code > LAST_SYLLABLE) return letter;
  return INITIALS.charAt(Math.floor((code - FIRST_SYLLABLE) / SYLLABLES_PER_INITIAL));
}

export const initialsOf = (word: string): string => [...word.normalize("NFC")].map(initialOf).join("");

export function groupByInitials<Entry extends { word: string }>(entries: readonly Entry[]): Map<string, Entry[]> {
  const groups = new Map<string, Entry[]>();
  for (const entry of entries) {
    const initials = initialsOf(entry.word);
    const group = groups.get(initials);
    if (group) group.push(entry);
    else groups.set(initials, [entry]);
  }
  return groups;
}
