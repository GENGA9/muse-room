// @ts-nocheck
import type { Segment, SessionView, Turn } from "./contract";
import { blockLength, type Block, parseBlocks, parseRuns, sliceRuns } from "./markdown";

export const PAGE_MERGE_LIMIT = 100;
export const PAGE_SPLIT_LIMIT = 220;
export const COMPACT_PAGE_SPLIT_LIMIT = 96;

export type PageSplitter = (text: string, named: boolean) => Block[][];

const MIN_PAGE_LIMIT = 20;
const LIMIT_SHRINK = 0.88;

export interface ScenePage {
  turnId: number;
  seq: number | null;
  kind: "narration" | "speech" | "player";
  speaker: string | null;
  portraitSpeaker: string | null;
  portrait: string | null;
  portraitFallbacks: string[];
  blocks: Block[];
}

const SENTENCE_END = /(?:[.!?…]+["'”’」』*)\]]*(?=\s|$)|[。！？]+["'”’」』*)\]]*)/g;
const CLAUSE_END = /(?:[,;—–:]["'”’」』*)\]]*(?=\s|$)|[，、；：]["'”’」』*)\]]*)/g;
const SPACE_RUN = /\s+/g;

export function pageLimitForWidth(widthPx: number, textScale = 1): number {
  return Math.max(MIN_PAGE_LIMIT, Math.floor(baseLimitForWidth(widthPx) / textScale ** 2));
}

function baseLimitForWidth(widthPx: number): number {
  if (!Number.isFinite(widthPx) || widthPx <= 0) return PAGE_SPLIT_LIMIT;
  if (widthPx <= 540) return COMPACT_PAGE_SPLIT_LIMIT;
  if (widthPx <= 760) return 145;
  return PAGE_SPLIT_LIMIT;
}

function collectEnds(text: string, pattern: RegExp): number[] {
  return [...text.matchAll(pattern)].map((match) => match.index + match[0].length);
}

function collectWordEnds(text: string): number[] {
  return [...text.matchAll(SPACE_RUN)].map((match) => match.index).filter((index) => index > 0);
}

function skipLeadingSpace(text: string, from: number): number {
  let index = from;
  while (index < text.length && /\s/.test(text[index]!)) index += 1;
  return index;
}

function trimEndIndex(text: string, start: number, end: number): number {
  let index = end;
  while (index > start && /\s/.test(text[index - 1]!)) index -= 1;
  return index;
}

function pickCut(
  start: number,
  limit: number,
  sentences: readonly number[],
  clauses: readonly number[],
  words: readonly number[],
): number {
  const maxEnd = start + limit;
  const sentence = sentences.filter((at) => at > start && at <= maxEnd).at(-1);
  if (sentence !== undefined) return sentence;
  const clause = clauses.filter((at) => at > start && at <= maxEnd).at(-1);
  if (clause !== undefined) return clause;
  const word = words.filter((at) => at > start && at <= maxEnd).at(-1);
  if (word !== undefined) return word;
  return maxEnd;
}

function splitBlock(block: Block, limit: number): Block[] {
  if (block.type === "rule" || blockLength(block) <= limit) return [block];
  const plain = block.runs.map((run) => run.text).join("");
  const sentences = collectEnds(plain, SENTENCE_END);
  const clauses = collectEnds(plain, CLAUSE_END);
  const words = collectWordEnds(plain);
  const parts: Block[] = [];
  let start = skipLeadingSpace(plain, 0);
  while (start < plain.length) {
    const remainingEnd = trimEndIndex(plain, start, plain.length);
    if (remainingEnd - start <= limit) {
      if (remainingEnd > start) parts.push({ type: block.type, runs: sliceRuns(block.runs, start, remainingEnd) });
      break;
    }
    const rawCut = pickCut(start, limit, sentences, clauses, words);
    const cut = trimEndIndex(plain, start, Math.min(plain.length, Math.max(start + 1, rawCut)));
    if (cut > start) {
      parts.push({ type: block.type, runs: sliceRuns(block.runs, start, cut) });
    }
    start = skipLeadingSpace(plain, Math.max(cut, rawCut));
  }
  return parts.length > 0 ? parts : [block];
}

export function paginate(text: string, limit = PAGE_SPLIT_LIMIT): Block[][] {
  const safeLimit = Math.max(MIN_PAGE_LIMIT, Math.floor(limit));
  const paragraphGap = Math.round(safeLimit * 0.28);
  const pages: Block[][] = [];
  let rules: Block[] = [];
  let lastLength = 0;
  for (const block of parseBlocks(text).flatMap((item) => splitBlock(item, safeLimit))) {
    if (block.type === "rule") {
      rules.push(block);
      continue;
    }
    const length = blockLength(block);
    const last = pages.at(-1);
    if (last && rules.length === 0 && lastLength + paragraphGap + length <= safeLimit) {
      last.push(block);
      lastLength += paragraphGap + length;
      continue;
    }
    pages.push([...rules, block]);
    rules = [];
    lastLength = length;
  }
  if (rules.length > 0) {
    if (pages.length > 0) pages.at(-1)!.push(...rules);
    else pages.push(rules);
  }
  return pages;
}

export function paginateToFit(text: string, limit: number, fits: (blocks: readonly Block[]) => boolean): Block[][] {
  let size = Math.max(MIN_PAGE_LIMIT, limit);
  let pages = paginate(text, size);
  while (size > MIN_PAGE_LIMIT && !pages.every(fits)) {
    size = Math.max(MIN_PAGE_LIMIT, Math.floor(size * LIMIT_SHRINK));
    pages = paginate(text, size);
  }
  return pages;
}

type Portrayal = Pick<ScenePage, "portraitSpeaker" | "portrait" | "portraitFallbacks">;

const NOBODY: Portrayal = { portraitSpeaker: null, portrait: null, portraitFallbacks: [] };

function portrayalOf(segment: Segment): Portrayal {
  return {
    portraitSpeaker: segment.speaker || null,
    portrait: segment.portrait ?? null,
    portraitFallbacks: segment.portraitFallbacks ?? [],
  };
}

function portrayalCarriedInto(turns: readonly Turn[]): Portrayal {
  let portrayal = NOBODY;
  for (const turn of turns) {
    for (const segment of turn.segments) {
      if (segment.kind === "speech") portrayal = portrayalOf(segment);
    }
  }
  return portrayal;
}

export function buildScenePages(session: SessionView, pendingText: string | null, limit: number | PageSplitter = PAGE_SPLIT_LIMIT): ScenePage[] {
  const split: PageSplitter = typeof limit === "number" ? (text) => paginate(text, limit) : limit;
  const latest = session.turns.at(-1);
  const playerPage = (turnId: number, text: string): ScenePage => ({
    turnId,
    seq: null,
    kind: "player",
    speaker: session.playerName,
    ...portrayalCarriedInto(session.turns),
    blocks: [{ type: "paragraph", runs: parseRuns(text) }],
  });
  if (pendingText !== null) return [playerPage((latest?.id ?? -1) + 1, pendingText)];
  if (!latest) return [];
  if (latest.segments.length === 0) return latest.playerText ? [playerPage(latest.id, latest.playerText)] : [];

  let carried = portrayalCarriedInto(session.turns.slice(0, -1));
  return latest.segments.flatMap((segment) => {
    if (segment.kind === "speech") carried = portrayalOf(segment);
    const portrayal = carried;
    return split(segment.text, segment.kind === "speech").map((blocks): ScenePage => ({
      turnId: latest.id,
      seq: segment.seq,
      kind: segment.kind,
      speaker: segment.kind === "speech" ? segment.speaker || "대화" : null,
      ...portrayal,
      blocks,
    }));
  });
}

function signatureOf(pages: readonly ScenePage[]): string {
  return JSON.stringify(pages.map((page) => [page.turnId, page.seq, page.blocks]));
}

interface ReadingSpot {
  seq: number | null;
  offset: number;
}

function letterCount(page: ScenePage): number {
  return page.blocks.reduce(
    (sum, block) => sum + (block.type === "rule" ? 0 : block.runs.map((run) => run.text).join("").replace(/\s+/g, "").length),
    0,
  );
}

function spotOf(pages: readonly ScenePage[], position: number): ReadingSpot {
  const seq = pages[position]?.seq ?? null;
  const offset = pages.slice(0, position).reduce((sum, page) => sum + (page.seq === seq ? letterCount(page) : 0), 0);
  return { seq, offset };
}

function findSpot(pages: readonly ScenePage[], spot: ReadingSpot): number {
  let found = 0;
  let offset = 0;
  for (const [index, page] of pages.entries()) {
    if (page.seq !== spot.seq) continue;
    if (offset > spot.offset) break;
    found = index;
    offset += letterCount(page);
  }
  return found;
}

export class SceneReader {
  private sessionId: string | null = null;
  private turnId = -1;
  private signature = "";
  private pages: readonly ScenePage[] = [];
  private position = 0;
  private spot: ReadingSpot = { seq: null, offset: 0 };

  get index(): number {
    return this.position;
  }

  get count(): number {
    return this.pages.length;
  }

  get page(): ScenePage | null {
    return this.pages[this.position] ?? null;
  }

  get atStart(): boolean {
    return this.position <= 0;
  }

  get atEnd(): boolean {
    return this.position >= this.pages.length - 1;
  }

  sync(session: SessionView, pages: readonly ScenePage[], unread: boolean): void {
    const signature = signatureOf(pages);
    const turnId = pages[0]?.turnId ?? -1;
    const last = Math.max(0, pages.length - 1);
    let keptSpot = false;
    if (this.sessionId !== session.id) {
      this.position = unread || session.turns.length <= 1 ? 0 : last;
    } else if (this.signature === signature) {
      keptSpot = true;
    } else {
      if (turnId < this.turnId) {
        this.position = last;
      } else if (turnId === this.turnId && this.spot.seq !== null) {
        this.position = findSpot(pages, this.spot);
        keptSpot = pages[this.position]?.seq === this.spot.seq;
      } else {
        this.position = 0;
      }
    }
    this.sessionId = session.id;
    this.turnId = turnId;
    this.signature = signature;
    this.pages = pages;
    this.position = Math.min(this.position, last);
    if (!keptSpot) this.spot = spotOf(pages, this.position);
  }

  private moveTo(position: number): void {
    this.position = position;
    this.spot = spotOf(this.pages, position);
  }

  reset(): void {
    this.sessionId = null;
    this.signature = "";
    this.pages = [];
    this.position = 0;
    this.turnId = -1;
    this.spot = { seq: null, offset: 0 };
  }

  next(): boolean {
    if (this.atEnd) return false;
    this.moveTo(this.position + 1);
    return true;
  }

  previous(): boolean {
    if (this.atStart) return false;
    this.moveTo(this.position - 1);
    return true;
  }

  skipToEnd(): boolean {
    if (this.atEnd) return false;
    this.moveTo(this.pages.length - 1);
    return true;
  }
}
