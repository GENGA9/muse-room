// @ts-nocheck
import { createElement } from "../desktop/dom";

export interface Run {
  text: string;
  bold: boolean;
  italic: boolean;
}

export type Block = { type: "paragraph" | "quote"; runs: Run[] } | { type: "rule" };

const RULE_LINE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const QUOTE_LINE = /^\s*>\s?(.*)$/;
const EMPHASIS = /\*\*(?=\S)([\s\S]*?\S)\*\*(?!\*)|\*(?=[^\s*])((?:\*\*[^*]*\*\*|[^*])*?[^\s*])\*(?!\*)/g;

export function parseRuns(text: string, bold = false, italic = false): Run[] {
  const runs: Run[] = [];
  const plain = (value: string) => {
    if (value) runs.push({ text: value, bold, italic });
  };
  let at = 0;
  for (const match of text.matchAll(EMPHASIS)) {
    plain(text.slice(at, match.index));
    const [whole, strong, emphasised] = match;
    runs.push(...(strong !== undefined ? parseRuns(strong, true, italic) : parseRuns(emphasised!, bold, true)));
    at = match.index + whole.length;
  }
  plain(text.slice(at));
  return runs;
}

export function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  let kind: "paragraph" | "quote" = "paragraph";
  let lines: string[] = [];
  const flush = () => {
    const joined = lines.join("\n").trim();
    if (joined) blocks.push({ type: kind, runs: parseRuns(joined) });
    lines = [];
  };
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    if (RULE_LINE.test(line)) {
      flush();
      blocks.push({ type: "rule" });
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    const quoted = QUOTE_LINE.exec(line);
    const next = quoted ? "quote" : "paragraph";
    if (next !== kind) flush();
    kind = next;
    lines.push(quoted ? quoted[1]! : line);
  }
  flush();
  return blocks;
}

export function blockLength(block: Block): number {
  return block.type === "rule" ? 0 : block.runs.reduce((sum, run) => sum + run.text.length, 0);
}

export function sliceRuns(runs: readonly Run[], from: number, to: number): Run[] {
  const sliced: Run[] = [];
  let offset = 0;
  for (const run of runs) {
    const start = Math.max(from - offset, 0);
    const end = Math.min(to - offset, run.text.length);
    if (start < end) sliced.push({ ...run, text: run.text.slice(start, end) });
    offset += run.text.length;
  }
  return sliced;
}

export function plainText(text: string): string {
  return parseBlocks(text)
    .flatMap((block) => (block.type === "rule" ? [] : [block.runs.map((run) => run.text).join("")]))
    .join(" ");
}

export function renderRuns(target: HTMLElement, runs: readonly Run[]): void {
  for (const run of runs) {
    let node: Node = document.createTextNode(run.text);
    if (run.italic) {
      const emphasis = createElement("em");
      emphasis.append(node);
      node = emphasis;
    }
    if (run.bold) {
      const strong = createElement("strong");
      strong.append(node);
      node = strong;
    }
    target.append(node);
  }
}

export function renderBlocks(blocks: readonly Block[]): HTMLElement[] {
  return blocks.map((block) => {
    if (block.type === "rule") return createElement("hr", { className: "rp-md-rule" });
    const element = block.type === "quote"
      ? createElement("blockquote", { className: "rp-md-quote" })
      : createElement("p", { className: "rp-md-paragraph" });
    renderRuns(element, block.runs);
    return element;
  });
}

export function renderMarkdown(target: HTMLElement, text: string): void {
  target.replaceChildren(...renderBlocks(parseBlocks(text)));
}
