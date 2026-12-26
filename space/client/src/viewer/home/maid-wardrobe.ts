// @ts-nocheck
import type { PictureRect } from "./clip-manifest";
import { MaidFigure } from "./maid-picture";
import { MAID_KEY, parseChosenMaid, type ChosenMaid, type MaidEntry, type MaidList, type MaidSource } from "./maid-set";
import { isRecord, isStorageHydrated, readRawStored, readStored, writeStored } from "./storage";

export const LAST_MAID_KEY = "muse.home.maid-here";
export const PORTRAITS_KEY = "muse.home.maid-portraits";
export const LONGEST_BOOT_WAIT_MS = 8000;
export const LIST_EVERY_MS = 5000;
export const RETRY_EVERY_MS = 30_000;
export const FOLLOW_EVERY_MS = 30_000;
const MOST_RETRIES = 10;
const FIGURES_KEPT = 2;
const PORTRAITS_KEPT = 24;
const LIST_LIMIT_MS = 15_000;

export interface MaidGlimpse extends ChosenMaid {
  width: number;
  height: number;
  face: PictureRect;
  portrait: string;
  opening: string;
}

export interface MaidRow {
  id: string;
  name: string;
  credit: string;
  portrait: string | null;
}

export interface MaidBoard {
  listed: boolean;
  unlisted: boolean;
  rows: MaidRow[];
  broken: MaidList["broken"];
  chosen: ChosenMaid | null;
  worn: boolean;
  reading: boolean;
  problem: string | null;
}

export interface WardrobeHost {
  source: MaidSource;
  changed(): void;
  report(board: MaidBoard): void;
  read?(entry: MaidEntry, source: MaidSource): Promise<MaidFigure>;
}

const keyOf = ({ id, revision }: MaidEntry): string => `${id}/${revision}`;

function creditOf({ source, author }: MaidEntry): string {
  return [author, source].filter(Boolean).join(" · ");
}

function isRect(value: unknown): value is PictureRect {
  return isRecord(value) && [value.x, value.y, value.w, value.h].every((part) => typeof part === "number" && part >= 0 && part <= 1);
}

export function recallGlimpse(): MaidGlimpse | null {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(LAST_MAID_KEY) ?? "null");
    const chosen = parseChosenMaid(stored);
    if (!chosen || !isRecord(stored) || !isRect(stored.face)) return null;
    const { width, height, face, portrait, opening } = stored;
    if (typeof width !== "number" || typeof height !== "number" || !(width > 0) || !(height > 0)) return null;
    if (typeof portrait !== "string" || typeof opening !== "string") return null;
    if (!portrait.startsWith("data:image/") || !opening.startsWith("data:image/")) return null;
    return { ...chosen, width, height, face, portrait, opening };
  } catch {
    return null;
  }
}

function rememberGlimpse(figure: MaidFigure | null): void {
  try {
    if (!figure) return localStorage.removeItem(LAST_MAID_KEY);
    const { entry: { id, name, width, height, face }, portrait, opening } = figure;
    localStorage.setItem(LAST_MAID_KEY, JSON.stringify({ id, name, width, height, face, portrait, opening }));
  } catch {
  }
}

function recallPortraits(): Array<[string, string]> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(PORTRAITS_KEY) ?? "null");
    if (!isRecord(stored)) return [];
    return Object.entries(stored).filter((pair): pair is [string, string] => typeof pair[1] === "string" && pair[1].startsWith("data:image/"));
  } catch {
    return [];
  }
}

function rememberPortraits(portraits: ReadonlyMap<string, string>): void {
  try {
    localStorage.setItem(PORTRAITS_KEY, JSON.stringify(Object.fromEntries([...portraits].slice(-PORTRAITS_KEPT))));
  } catch {
  }
}

function mayShowClips(): boolean {
  if (globalThis.document?.hidden) return false;
  return !globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

export class MaidWardrobe {
  private chosen: ChosenMaid | null;
  private worn: MaidFigure | null = null;
  private list: MaidList | null = null;
  private listFailed = false;
  private problem: string | null = null;
  private reading = false;
  private guessed = false;
  private turn = 0;
  private retries = 0;
  private boot: Promise<void> | null = null;
  private endBoot: () => void = () => {};
  private bootTimer: ReturnType<typeof setTimeout> | undefined;
  private listTimer: ReturnType<typeof setTimeout> | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private followTimer: ReturnType<typeof setTimeout> | undefined;
  private listing: Promise<MaidList> | null = null;
  private readonly figures = new Map<string, Promise<MaidFigure>>();
  private readonly portraits = new Map<string, string>(recallPortraits());
  private readonly portraitless = new Set<string>();
  private failed: { key: string; at: number } | null = null;
  private painting = false;
  private watching = false;
  private disposed = false;
  readonly glimpse: MaidGlimpse | null;

  constructor(private readonly host: WardrobeHost) {
    this.chosen = parseChosenMaid(readStored(MAID_KEY));
    const last = recallGlimpse();
    if (!this.chosen && last && !isStorageHydrated() && readRawStored(MAID_KEY) === null) {
      this.chosen = { id: last.id, name: last.name };
      this.guessed = true;
    }
    this.glimpse = last?.id === this.chosen?.id ? last : null;
    if (this.chosen) this.start();
  }

  get figure(): MaidFigure | null {
    return this.worn;
  }

  get expected(): ChosenMaid | null {
    return this.boot ? this.chosen : null;
  }

  get settled(): Promise<void> | null {
    return this.boot;
  }

  get board(): MaidBoard {
    const maids = this.list?.maids ?? [];
    return {
      listed: this.list !== null,
      unlisted: this.listFailed,
      rows: maids.map((entry) => ({
        id: entry.id,
        name: entry.name,
        credit: creditOf(entry),
        portrait: this.portraits.get(keyOf(entry)) ?? null,
      })),
      broken: this.list?.broken ?? [],
      chosen: this.chosen,
      worn: this.worn !== null,
      reading: this.reading,
      problem: this.problem,
    };
  }

  choose(id: string | null): void {
    this.guessed = false;
    this.retries = 0;
    if (id === null) return this.takeOff(true);
    const entry = this.list?.maids.find((maid) => maid.id === id);
    if (!entry) return;
    this.chosen = { id: entry.id, name: entry.name };
    this.problem = null;
    writeStored(MAID_KEY, this.chosen);
    void this.wear(entry);
  }

  restored(): void {
    if (this.guessed && readRawStored(MAID_KEY) === null) return;
    this.guessed = false;
    const stored = parseChosenMaid(readStored(MAID_KEY));
    if (stored?.id === this.chosen?.id) return;
    this.retries = 0;
    if (!stored) return this.takeOff(false);
    this.chosen = stored;
    this.problem = null;
    this.host.report(this.board);
    void this.seek();
  }

  watch(on: boolean): void {
    this.watching = on;
    clearTimeout(this.listTimer);
    if (!on) return;
    this.portraitless.clear();
    const look = async () => {
      await this.refresh();
      if (this.watching && !this.disposed) this.listTimer = setTimeout(() => void look(), LIST_EVERY_MS);
    };
    void look();
  }

  dispose(): void {
    this.disposed = true;
    this.watching = false;
    this.turn++;
    for (const timer of [this.bootTimer, this.listTimer, this.retryTimer, this.followTimer]) clearTimeout(timer);
    this.finishBoot();
  }

  private start(): void {
    this.boot = new Promise((resolve) => (this.endBoot = resolve));
    this.bootTimer = setTimeout(() => this.finishBoot(), LONGEST_BOOT_WAIT_MS);
    void this.seek();
  }

  private finishBoot(): void {
    clearTimeout(this.bootTimer);
    this.boot = null;
    this.endBoot();
  }

  private readList(): Promise<MaidList> {
    this.listing ??= new Promise<MaidList>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("maid list timed out")), LIST_LIMIT_MS);
      this.host.source.list().then(resolve, reject).finally(() => clearTimeout(timer));
    }).then(
      (list) => {
        this.listFailed = false;
        return list;
      },
      (error) => {
        this.listFailed = true;
        throw error;
      },
    ).finally(() => (this.listing = null));
    return this.listing;
  }

  private async refresh(): Promise<void> {
    try {
      this.list = await this.readList();
    } catch (error) {
      console.warn("maid list", error);
      if (!this.disposed) this.host.report(this.board);
      return;
    }
    if (this.disposed) return;
    this.host.report(this.board);
    const entry = this.list.maids.find(({ id }) => id === this.chosen?.id);
    if (entry && !this.reading) {
      const outdated = this.worn ? this.worn.entry.revision !== entry.revision : this.problem !== null;
      if (outdated && !this.failedLately(entry)) await this.wear(entry);
    }
    if (entry && this.worn?.entry.id === entry.id && this.worn.entry.revision === entry.revision) this.worn.offerClips(entry);
    void this.paintPortraits();
  }

  private follow(): void {
    clearTimeout(this.followTimer);
    if (!this.worn || this.disposed) return;
    this.followTimer = setTimeout(async () => {
      if (!this.watching && !this.reading && mayShowClips()) await this.refresh();
      this.follow();
    }, FOLLOW_EVERY_MS);
  }

  private failedLately(entry: MaidEntry): boolean {
    return this.failed?.key === keyOf(entry) && Date.now() - this.failed.at < RETRY_EVERY_MS;
  }

  private async seek(): Promise<void> {
    const turn = ++this.turn;
    clearTimeout(this.retryTimer);
    this.reading = true;
    this.host.report(this.board);
    try {
      this.list = await this.readList();
    } catch (error) {
      console.warn("maid list", error);
      if (turn === this.turn) this.fail("메이드 목록을 읽지 못했습니다.");
      return;
    }
    if (turn !== this.turn) return;
    const entry = this.list.maids.find(({ id }) => id === this.chosen?.id);
    if (entry) return this.wear(entry);
    const broken = this.list.broken.find(({ id }) => id === this.chosen?.id);
    this.fail(broken?.reason ?? "등록된 그림 세트를 찾지 못했습니다.");
  }

  private async wear(entry: MaidEntry): Promise<void> {
    const turn = ++this.turn;
    clearTimeout(this.retryTimer);
    this.reading = true;
    this.host.report(this.board);
    let figure: MaidFigure;
    try {
      figure = await this.open(entry);
    } catch (error) {
      console.warn(`maid ${entry.id}`, error);
      this.failed = { key: keyOf(entry), at: Date.now() };
      if (turn === this.turn) this.fail("기본 그림을 읽지 못했습니다.", entry.id);
      return;
    }
    if (turn !== this.turn) return;
    this.reading = false;
    this.problem = null;
    this.retries = 0;
    this.worn = figure;
    figure.offerClips(entry);
    this.follow();
    if (this.chosen?.name !== entry.name) {
      this.chosen = { id: entry.id, name: entry.name };
      if (!this.guessed) writeStored(MAID_KEY, this.chosen);
    }
    rememberGlimpse(figure);
    this.finishBoot();
    this.host.changed();
    this.host.report(this.board);
  }

  private takeOff(persist: boolean): void {
    this.turn++;
    clearTimeout(this.retryTimer);
    clearTimeout(this.followTimer);
    const changes = this.worn !== null || this.boot !== null;
    this.chosen = null;
    this.worn = null;
    this.reading = false;
    this.problem = null;
    if (persist) writeStored(MAID_KEY, null);
    rememberGlimpse(null);
    this.finishBoot();
    if (changes) this.host.changed();
    this.host.report(this.board);
  }

  private fail(problem: string, id?: string): void {
    this.reading = false;
    const keeps = this.worn !== null && this.worn.entry.id === (id ?? this.chosen?.id);
    if (!keeps) {
      const wasWorn = this.worn !== null;
      this.worn = null;
      this.problem = problem;
      this.finishBoot();
      if (wasWorn) this.host.changed();
      if (this.retries++ < MOST_RETRIES) this.retryTimer = setTimeout(() => void this.seek(), RETRY_EVERY_MS);
    }
    this.host.report(this.board);
  }

  private open(entry: MaidEntry): Promise<MaidFigure> {
    const key = keyOf(entry);
    const known = this.figures.get(key);
    if (known) {
      this.figures.delete(key);
      this.figures.set(key, known);
      return known;
    }
    const read = this.host.read ?? ((maid: MaidEntry, source: MaidSource) => MaidFigure.read(maid, source));
    const figure = read(entry, this.host.source);
    this.figures.set(key, figure);
    figure.then(
      ({ portrait }) => {
        for (const old of [...this.portraits.keys()].filter((known) => known.startsWith(`${entry.id}/`))) this.portraits.delete(old);
        this.portraits.set(key, portrait);
        rememberPortraits(this.portraits);
        this.portraitless.delete(key);
      },
      () => {
        this.portraitless.add(key);
        if (this.figures.get(key) === figure) this.figures.delete(key);
      },
    );
    for (const oldest of [...this.figures.keys()].slice(0, Math.max(0, this.figures.size - FIGURES_KEPT))) this.figures.delete(oldest);
    return figure;
  }

  private async paintPortraits(): Promise<void> {
    if (this.painting) return;
    this.painting = true;
    try {
      for (const entry of this.list?.maids ?? []) {
        const key = keyOf(entry);
        if (this.portraits.has(key) || this.portraitless.has(key)) continue;
        if (!this.watching || this.disposed) return;
        await this.open(entry).catch(() => {});
        if (this.disposed) return;
        this.host.report(this.board);
      }
    } finally {
      this.painting = false;
    }
  }
}
