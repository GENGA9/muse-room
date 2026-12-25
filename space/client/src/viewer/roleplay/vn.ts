// @ts-nocheck
import type { Segment, SessionView, Turn } from "./contract";
import { blockLength, type Block, parseBlocks, parseRuns, sliceRuns } from "./markdown";

export const PAGE_MERGE_LIMIT = 100;
export const PAGE_SPLIT_LIMIT = 220;

export interface ScenePage {
  turnId: number;
  seq: number | null;
  kind: "narration" | "speech" | "player";
  speaker: string | null;
  portrait: string | null;
  portraitFallbacks: string[];
  blocks: Block[];
}

const SENTENCE_BREAK = /[.!?…。！？]["'”’」』*)\]]*\s+|\n+/g;

function splitBlock(block: Block): Block[] {
  if (block.type === "rule" || blockLength(block) <= PAGE_SPLIT_LIMIT) return [block];
  const plain = block.runs.map((run) => run.text).join("");
  const breaks = [...plain.matchAll(SENTENCE_BREAK)].map((match) => match.index + match[0].length);
  const cuts: number[] = [];
  let start = 0;
  while (plain.length - start > PAGE_SPLIT_LIMIT) {
    const limit = start + PAGE_SPLIT_LIMIT;
    const cut = breaks.filter((at) => at > start && at <= limit).at(-1) ?? breaks.find((at) => at > limit);
    if (cut === undefined || cut >= plain.length) break;
    cuts.push(cut);
    start = cut;
  }
  return [...cuts, plain.length].map((end, index) => {
    const from = index === 0 ? 0 : cuts[index - 1]!;
    return { type: block.type, runs: sliceRuns(block.runs, from, from + plain.slice(from, end).trimEnd().length) };
  });
}

export function paginate(text: string): Block[][] {
  const pages: Block[][] = [];
  let rules: Block[] = [];
  let lastLength = 0;
  for (const block of parseBlocks(text).flatMap(splitBlock)) {
    if (block.type === "rule") {
      rules.push(block);
      continue;
    }
    const length = blockLength(block);
    const last = pages.at(-1);
    if (last && rules.length === 0 && lastLength + length <= PAGE_MERGE_LIMIT) {
      last.push(block);
      lastLength += length;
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

type Portrayal = Pick<ScenePage, "portrait" | "portraitFallbacks">;

const NOBODY: Portrayal = { portrait: null, portraitFallbacks: [] };

function portrayalOf(segment: Segment): Portrayal {
  return { portrait: segment.portrait ?? null, portraitFallbacks: segment.portraitFallbacks ?? [] };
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

export function buildScenePages(session: SessionView, pendingText: string | null): ScenePage[] {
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
    return paginate(segment.text).map((blocks): ScenePage => ({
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

export class SceneReader {
  private sessionId: string | null = null;
  private turnId = -1;
  private signature = "";
  private pages: readonly ScenePage[] = [];
  private position = 0;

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
    if (this.sessionId !== session.id) {
      this.position = unread || session.turns.length <= 1 ? 0 : last;
    } else if (this.signature !== signature) {
      this.position = turnId < this.turnId ? last : 0;
    }
    this.sessionId = session.id;
    this.turnId = turnId;
    this.signature = signature;
    this.pages = pages;
    this.position = Math.min(this.position, last);
  }

  reset(): void {
    this.sessionId = null;
    this.signature = "";
    this.pages = [];
    this.position = 0;
    this.turnId = -1;
  }

  next(): boolean {
    if (this.atEnd) return false;
    this.position += 1;
    return true;
  }

  previous(): boolean {
    if (this.atStart) return false;
    this.position -= 1;
    return true;
  }

  skipToEnd(): boolean {
    if (this.atEnd) return false;
    this.position = this.pages.length - 1;
    return true;
  }
}
