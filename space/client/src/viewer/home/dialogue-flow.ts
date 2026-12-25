// @ts-nocheck
import { type SpokenLine, shownLine } from "../desktop/speech-bubble";
import { readingMs, type TypingStep, typingMs, typingSteps } from "./dialogue-pace";
import { type PageRange, splitPages } from "./dialogue-pages";

export interface HomeSpokenLine extends SpokenLine {
  audio?: string | null;
}

export interface DialogueFrame {
  page: string;
  shown: number;
  full: boolean;
  pageNumber: number;
  pageCount: number;
}

export interface DialogueView {
  fits(page: string): boolean;
  isInstant(): boolean;
  open(line: string): void;
  draw(frame: DialogueFrame): void;
  close(): void;
}

interface Line {
  text: string;
  audio: string | null;
  heardAt: number;
  expiresAt: number;
  startsAt: number;
  voicePending: boolean;
  voiceEndsAt: number;
  pages: PageRange[];
  pageIndex: number;
  anchor: number;
  reached: number;
  steps: TypingStep[];
  stepsFrom: number;
  stepsAt: number;
  pageShownAt: number;
  pageFullAt: number | null;
  turnsAt: number;
}

export const VOICE_WAIT_MS = 800;
export const LINGER_MS = 600;
const TURNING_REST = { share: 0.15, longestMs: 1200 };
const CLOSING_REST = { share: 0.05, longestMs: 300 };
const FASTEST_SCALE = 0.5;
const LONGEST_TIMER_MS = 60_000;

export class DialogueFlow {
  private line: Line | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private voice: Promise<unknown> | null = null;

  constructor(private readonly view: DialogueView) {}

  get speaking(): boolean {
    return this.line !== null || this.voice !== null;
  }

  get typing(): boolean {
    return this.line !== null && this.line.pageFullAt === null;
  }

  hear(spoken: HomeSpokenLine, ageSeconds: number, voice: Promise<unknown> | null): void {
    const { holdSec, audio = null } = spoken;
    if (voice) this.followVoice(voice);
    if (holdSec === null) return this.dismiss();
    const text = shownLine(spoken);
    if (!text?.trim()) {
      if (this.line?.expiresAt === Infinity) this.dismiss();
      return;
    }
    const secondsLeft = holdSec === 0 ? Infinity : holdSec - ageSeconds;
    if (secondsLeft <= 0 && !voice) return;

    const now = performance.now();
    const waitsForVoice = voice !== null && audio !== null && !this.view.isInstant();
    const line: Line = {
      text,
      audio,
      heardAt: now,
      expiresAt: now + Math.max(0, secondsLeft) * 1000,
      startsAt: waitsForVoice ? now + VOICE_WAIT_MS : now,
      voicePending: voice !== null,
      voiceEndsAt: 0,
      pages: splitPages(text, (page) => this.view.fits(page)),
      pageIndex: 0,
      anchor: 0,
      reached: 0,
      steps: [],
      stepsFrom: 0,
      stepsAt: now,
      pageShownAt: now,
      pageFullAt: null,
      turnsAt: now,
    };
    this.line = line;
    this.view.open(text);
    this.showPage(line, 0, line.startsAt);
    this.tick();
    void voice?.then(
      () => this.voiceOver(line),
      () => this.voiceOver(line),
    );
  }

  voiceTimed(audio: string, seconds: number, startedAt: number): void {
    const { line } = this;
    if (!line?.voicePending || line.audio !== audio || startedAt < line.heardAt) return;
    if (!Number.isFinite(seconds) || seconds <= 0) return;
    const now = performance.now();
    this.catchUp(line, now);
    line.voiceEndsAt = startedAt + seconds * 1000;
    this.stopWaiting(line, now);
    this.pace(line, now);
    this.tick();
  }

  press(): void {
    const { line } = this;
    if (!line) return;
    const now = performance.now();
    this.catchUp(line, now);
    if (line.pageFullAt === null) {
      this.stopWaiting(line, now);
      this.completePage(line, now);
    } else if (line.pageIndex < line.pages.length - 1) {
      this.showPage(line, line.pageIndex + 1, now);
    } else {
      return this.dismiss();
    }
    this.tick();
  }

  relayout(): void {
    const { line } = this;
    if (!line) return;
    const pages = splitPages(line.text, (page) => this.view.fits(page));
    const isSame =
      pages.length === line.pages.length &&
      pages.every(({ start, end }, index) => start === line.pages[index].start && end === line.pages[index].end);
    if (isSame) return;
    const now = performance.now();
    this.catchUp(line, now);
    const { anchor } = line;
    line.pages = pages;
    this.showPage(line, Math.max(0, pages.findIndex(({ end }) => anchor < end)), Math.max(now, line.startsAt));
    line.anchor = anchor;
    this.tick();
  }

  dismiss(): void {
    clearTimeout(this.timer);
    this.line = null;
    this.view.close();
  }

  private followVoice(voice: Promise<unknown>): void {
    this.voice = voice;
    const release = () => {
      if (this.voice === voice) this.voice = null;
    };
    void voice.then(release, release);
  }

  private voiceOver(line: Line): void {
    if (line !== this.line) return;
    const now = performance.now();
    this.catchUp(line, now);
    line.voicePending = false;
    line.voiceEndsAt = 0;
    this.stopWaiting(line, now);
    this.pace(line, now);
    this.tick();
  }

  private stopWaiting(line: Line, now: number): void {
    line.startsAt = Math.min(line.startsAt, now);
    line.pageShownAt = Math.min(line.pageShownAt, now);
  }

  private showPage(line: Line, index: number, at: number): void {
    const page = line.pages[index];
    line.pageIndex = index;
    line.anchor = page.start;
    line.reached = Math.max(line.reached, page.start);
    line.pageShownAt = at;
    line.pageFullAt = null;
    this.pace(line, at);
  }

  private pace(line: Line, at: number): void {
    const unshown = this.unshown(line, line.pageIndex);
    const own = typingMs(unshown);
    let scale = 1;
    line.turnsAt = at;
    if (line.voiceEndsAt > at) {
      const later = line.pages.reduce(
        (sum, _, index) => (index > line.pageIndex ? sum + typingMs(this.unshown(line, index)) : sum),
        0,
      );
      const share = own > 0 ? ((line.voiceEndsAt - at) * own) / (own + later) : 0;
      const rest = line.pageIndex < line.pages.length - 1 ? TURNING_REST : CLOSING_REST;
      const typed = share - Math.min(rest.longestMs, share * rest.share);
      if (own > 0) scale = Math.max(FASTEST_SCALE, typed / own);
      line.turnsAt = at + share;
    }
    line.stepsFrom = line.reached;
    line.stepsAt = at;
    line.steps = typingSteps(unshown).map(({ end, at: moment }) => ({ end, at: moment * scale }));
  }

  private unshown(line: Line, index: number): string {
    const { start, end } = line.pages[index];
    return line.text.slice(Math.max(start, line.reached), end);
  }

  private completePage(line: Line, now: number): void {
    line.reached = Math.max(line.reached, line.pages[line.pageIndex].end);
    line.pageFullAt = now;
  }

  private catchUp(line: Line, now: number): void {
    if (line.pageFullAt !== null || now < line.startsAt) return;
    const elapsed = now - line.stepsAt;
    const step = line.steps.filter(({ at }) => at <= elapsed).at(-1);
    if (step) line.reached = Math.max(line.reached, line.stepsFrom + step.end);
    if (this.view.isInstant() || line.reached >= line.pages[line.pageIndex].end) this.completePage(line, now);
  }

  private tick(): void {
    clearTimeout(this.timer);
    const { line } = this;
    if (!line) return;
    const now = performance.now();
    this.catchUp(line, now);
    let nextAt = this.nextChangeAt(line, now);
    if (nextAt <= now) {
      if (line.pageIndex === line.pages.length - 1) return this.dismiss();
      this.showPage(line, line.pageIndex + 1, now);
      this.catchUp(line, now);
      nextAt = this.nextChangeAt(line, now);
    }
    this.draw(line);
    if (nextAt === Infinity) return;
    this.timer = setTimeout(() => this.tick(), Math.min(LONGEST_TIMER_MS, Math.max(1, nextAt - now)));
  }

  private nextChangeAt(line: Line, now: number): number {
    if (now < line.startsAt) return line.startsAt;
    if (line.pageFullAt === null) {
      const step = line.steps.find(({ at }) => line.stepsAt + at > now);
      return step ? line.stepsAt + step.at : now + 1;
    }
    const { start, end } = line.pages[line.pageIndex];
    const settledAt = line.pageFullAt + LINGER_MS;
    const readAt =
      line.pages.length > 1 ? Math.max(settledAt, line.pageShownAt + readingMs(line.text.slice(start, end))) : settledAt;
    if (line.pageIndex < line.pages.length - 1) return Math.max(readAt, line.turnsAt);
    return line.voicePending ? Infinity : Math.max(readAt, line.expiresAt);
  }

  private draw(line: Line): void {
    const { start, end } = line.pages[line.pageIndex];
    this.view.draw({
      page: line.text.slice(start, end),
      shown: Math.min(line.reached, end) - start,
      full: line.pageFullAt !== null,
      pageNumber: line.pageIndex + 1,
      pageCount: line.pages.length,
    });
  }
}
