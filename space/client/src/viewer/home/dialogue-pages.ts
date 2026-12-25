// @ts-nocheck
export interface PageRange {
  start: number;
  end: number;
}

const SENTENCE_END = /[.!?…~♪]+["'”’」』)\]]*(?=\s)|[。！？]+["'”’」』)\]]*|\n/g;
const SPACE = /\s/;
const UNSPACED_SCRIPT = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;
const LETTER = /[\p{L}\p{N}]/u;
const LEAST_SENTENCE_FILL = 1 / 3;

const graphemes = new Intl.Segmenter("ko", { granularity: "grapheme" });
const japaneseWords = new Intl.Segmenter("ja", { granularity: "word" });

export function graphemeEnds(text: string): number[] {
  return Array.from(graphemes.segment(text), ({ index, segment }) => index + segment.length);
}

function wordEnds(text: string): number[] {
  const ends = new Set<number>();
  for (const { index } of text.matchAll(/\s+/g)) ends.add(index);
  for (const { index } of japaneseWords.segment(text)) {
    if (UNSPACED_SCRIPT.test(text.charAt(index - 1)) && LETTER.test(text.charAt(index))) ends.add(index);
  }
  return [...ends].sort((a, b) => a - b);
}

function skipSpace(text: string, from: number): number {
  let index = from;
  while (index < text.length && SPACE.test(text[index])) index++;
  return index;
}

function trimEnd(text: string, start: number, end: number): number {
  let index = end;
  while (index > start && SPACE.test(text[index - 1])) index--;
  return index;
}

function lastFitting(ends: number[], fitsUntil: (end: number) => boolean): number | null {
  let low = 0;
  let high = ends.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (fitsUntil(ends[middle])) low = middle + 1;
    else high = middle;
  }
  return low > 0 ? ends[low - 1] : null;
}

export function splitPages(text: string, fits: (page: string) => boolean): PageRange[] {
  const sentences = Array.from(text.matchAll(SENTENCE_END), (match) => match.index + match[0].length);
  const words = wordEnds(text);
  const letters = graphemeEnds(text);
  const textEnd = trimEnd(text, 0, text.length);
  const pages: PageRange[] = [];

  let start = skipSpace(text, 0);
  while (start < textEnd) {
    const fitsUntil = (end: number) => fits(text.slice(start, trimEnd(text, start, end)));
    const ahead = (ends: number[]) => ends.filter((end) => end > start && end <= textEnd);
    let end = textEnd;
    if (!fitsUntil(textEnd)) {
      const word = lastFitting(ahead(words), fitsUntil);
      const longest = word ?? lastFitting(ahead(letters), fitsUntil) ?? ahead(letters)[0];
      const leastEnd = start + (longest - start) * LEAST_SENTENCE_FILL;
      end = ahead(sentences).filter((candidate) => candidate <= longest && candidate >= leastEnd).at(-1) ?? longest;
    }
    pages.push({ start, end: trimEnd(text, start, end) });
    start = skipSpace(text, end);
  }
  return pages;
}
