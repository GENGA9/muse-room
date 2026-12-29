// @ts-nocheck
import type { ExpressionName } from "../../expressions";
import lineData from "./drawing-lines.json";

export type Situation = keyof (typeof lineData)["situations"];
export type ResultMood = keyof (typeof lineData)["results"];

export interface Saying {
  expression: ExpressionName;
  text: string;
}

export interface Slots {
  정답?: string | null;
  추측?: string | null;
}

export interface TalkHost {
  now(): number;
  random(): number;
  show(saying: { expression: ExpressionName; text: string | null }): void;
}

export interface Lines {
  situations: Readonly<Record<Situation, { expression: string; lines: readonly string[] }>>;
  results: Readonly<Record<ResultMood, readonly (readonly { expression: string; text: string }[])[]>>;
}

export const KOREAN_LINES: Lines = lineData;
const SMALL_TALK_GAP_MS = 9_000;
const SLOT = /\{(정답|추측|answer|guess)(?:\|([^|}]*)\|([^|}]*))?\}/g;
const SLOT_NAMES: Readonly<Record<string, keyof Slots>> = { 정답: "정답", 추측: "추측", answer: "정답", guess: "추측" };
const ALWAYS_SAID: ReadonlySet<Situation> = new Set(["muse-guess", "muse-hit", "muse-missed", "saw-writing", "skipped", "my-hit", "my-missed", "my-wrong", "my-near", "muse-near", "muse-nearly", "quit-midway", "midway-many", "midway-few", "new-record"]);

function endsWithConsonant(word: string): boolean {
  const last = word.charCodeAt(word.length - 1);
  return last >= 0xac00 && last <= 0xd7a3 && (last - 0xac00) % 28 !== 0;
}

export function fillLine(line: string, slots: Slots): string | null {
  let complete = true;
  const text = line.replace(SLOT, (_, name: string, afterConsonant = "", afterVowel = "") => {
    const value = slots[SLOT_NAMES[name]!]?.trim();
    if (!value) {
      complete = false;
      return "";
    }
    return value + (endsWithConsonant(value) ? afterConsonant : afterVowel);
  });
  return complete ? text : null;
}

export function allTableLines({ situations }: Lines = KOREAN_LINES): string[] {
  return Object.values(situations).flatMap(({ lines }) => lines);
}

export class Talk {
  quiet = false;
  latest: string | null = null;
  private readonly used = new Set<string>();
  private lastAt = -Infinity;
  private small: { situation: Situation; own: string | null; gapMs: number } | null = null;
  private next: { at: number; situation: Situation; slots: Slots } | null = null;

  constructor(
    private readonly host: TalkHost,
    public lines: Lines = KOREAN_LINES,
  ) {}

  startGame(): void {
    this.used.clear();
    this.clear();
  }

  clear(): void {
    this.small = null;
    this.next = null;
    this.latest = null;
  }

  say(situation: Situation, slots: Slots = {}, own: string | null = null): void {
    this.clear();
    if (this.quiet && !ALWAYS_SAID.has(situation)) return this.face(situation);
    this.speak(situation, slots, own);
  }

  sayAfter(ms: number, situation: Situation, slots: Slots = {}): void {
    this.next = { at: this.host.now() + ms, situation, slots };
  }

  chat(situation: Situation, own: string | null = null, gapMs = SMALL_TALK_GAP_MS): void {
    if (this.quiet) return;
    this.small = { situation, own, gapMs };
    this.tick();
  }

  tick(): void {
    const now = this.host.now();
    if (this.next && now >= this.next.at) {
      const { situation, slots } = this.next;
      return this.say(situation, slots);
    }
    if (!this.small || this.next || now - this.lastAt < this.small.gapMs) return;
    const { situation, own } = this.small;
    this.small = null;
    this.speak(situation, {}, own);
  }

  result(mood: ResultMood): readonly Saying[] {
    this.clear();
    const choices = this.lines.results[mood];
    return choices[Math.floor(this.host.random() * choices.length)] as readonly Saying[];
  }

  private speak(situation: Situation, slots: Slots, own: string | null): void {
    const ready = own ? [own] : this.lines.situations[situation].lines.map((line) => ({ line, text: fillLine(line, slots) }))
      .filter(({ line, text }) => text !== null && !this.used.has(line))
      .map(({ line, text }) => ({ line, text: text! }));
    const chosen = ready[Math.floor(this.host.random() * ready.length)];
    if (chosen === undefined) return this.face(situation);
    this.lastAt = this.host.now();
    if (typeof chosen !== "string") this.used.add(chosen.line);
    this.latest = typeof chosen === "string" ? chosen : chosen.text;
    this.host.show({ expression: this.expressionOf(situation), text: this.latest });
  }

  private face(situation: Situation): void {
    this.host.show({ expression: this.expressionOf(situation), text: null });
  }

  private expressionOf(situation: Situation): ExpressionName {
    return this.lines.situations[situation].expression as ExpressionName;
  }
}
