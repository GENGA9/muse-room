// @ts-nocheck
import type { ClipPart } from "./clip-scene";

export type Remedy = "play" | "kick" | "seek";
export type Moment = Remedy | "part" | "voice" | "pause" | "waiting" | "stalled";
export type StallEnd = Remedy | "self" | "cut";

export interface StallNote {
  part: ClipPart;
  seconds: number;
  ms: number;
  starved: boolean;
  near: Moment[];
  ended: StallEnd;
  tries: number;
  attached: number;
  paused: boolean;
}

export type StallStart = Pick<StallNote, "part" | "seconds" | "starved" | "attached" | "paused">;

const BEFORE_MS = 700;
const JUST_AFTER_MS = 150;
const REMEDY_WORKS_WITHIN_MS = 600;
const TRIES_TO_DOUBT = 3;
const MOST_STALLS = 12;
const STRONGEST_FIRST: readonly Remedy[] = ["seek", "kick", "play"];
const REMEDIES: ReadonlySet<Moment> = new Set<Moment>(STRONGEST_FIRST);
const SIGNS: ReadonlySet<Moment> = new Set<Moment>(["waiting", "stalled"]);

const isRemedy = (moment: Moment): moment is Remedy => REMEDIES.has(moment);

export class ShowJournal {
  private moments: { moment: Moment; at: number }[] = [];
  private readonly closed: StallNote[] = [];
  private open: { start: StallStart; from: number } | null = null;

  note(moment: Moment): void {
    this.moments.push({ moment, at: performance.now() });
  }

  stalled(start: StallStart, from: number): void {
    this.open ??= { start, from };
  }

  moved(at = performance.now()): void {
    this.finish(at, this.remedyBefore(at));
  }

  close(): void {
    this.finish(performance.now(), "cut");
  }

  get stalls(): StallNote[] {
    const running = this.open && this.describe(performance.now(), "cut");
    return [...this.closed, ...(running ? [running] : [])];
  }

  private finish(at: number, ended: StallEnd): void {
    const stall = this.describe(at, ended);
    this.open = null;
    this.moments = this.moments.filter((known) => at - known.at <= BEFORE_MS);
    if (stall && this.closed.length < MOST_STALLS) this.closed.push(stall);
  }

  private describe(at: number, ended: StallEnd): StallNote | null {
    if (!this.open) return null;
    const { start, from } = this.open;
    const near = this.moments.filter((known) => {
      const until = SIGNS.has(known.moment) ? at : isRemedy(known.moment) ? from : from + JUST_AFTER_MS;
      return known.at >= from - BEFORE_MS && known.at <= until;
    });
    return { ...start, ms: at - from, near: [...new Set(near.map(({ moment }) => moment))], ended, tries: this.moments.filter((known) => known.moment === "play" && known.at >= from && known.at <= at).length };
  }

  private remedyBefore(at: number): StallEnd {
    const from = this.open?.from ?? at;
    const tried = (remedy: Remedy) => this.moments.filter((known) => known.moment === remedy && known.at >= from && known.at <= at);
    const works = (remedy: Remedy) => {
      const tries = tried(remedy);
      return tries.length > 0 && tries.length < TRIES_TO_DOUBT && at - tries.at(-1)!.at <= REMEDY_WORKS_WITHIN_MS;
    };
    return STRONGEST_FIRST.find(works) ?? "self";
  }
}
