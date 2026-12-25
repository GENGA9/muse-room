// @ts-nocheck
import { graphemeEnds } from "./dialogue-pages";

export interface TypingStep {
  end: number;
  at: number;
}

const LETTER_MS = 36;
const COMMA_PAUSE_MS = 120;
const SENTENCE_PAUSE_MS = 260;
const READING_LETTERS_PER_SECOND = 12;
const LEAST_READING_MS = 1600;

const COMMA = /^[,、，;:·]$/;
const SENTENCE_MARK = /^[.!?…。！？~♪]$/;
const MARK_OR_CLOSER = /^[.!?…。！？~♪"'”’」』)\]]$/;

function pauseAfter(letter: string, next: string): number {
  if (COMMA.test(letter)) return COMMA_PAUSE_MS;
  if (!SENTENCE_MARK.test(letter) || MARK_OR_CLOSER.test(next)) return 0;
  return /\d/.test(next) ? 0 : SENTENCE_PAUSE_MS;
}

export function typingSteps(text: string): TypingStep[] {
  const ends = graphemeEnds(text);
  let at = 0;
  return ends.map((end, index) => {
    if (index > 0) at += pauseAfter(text.slice(ends[index - 2] ?? 0, ends[index - 1]), text.slice(ends[index - 1], end));
    at += LETTER_MS;
    return { end, at };
  });
}

export function typingMs(text: string): number {
  return typingSteps(text).at(-1)?.at ?? 0;
}

export function readingMs(text: string): number {
  return Math.max(LEAST_READING_MS, (graphemeEnds(text).length / READING_LETTERS_PER_SECOND) * 1000);
}
