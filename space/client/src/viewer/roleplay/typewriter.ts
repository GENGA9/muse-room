// @ts-nocheck
interface RevealPart {
  node: Node;
  text: string;
}

interface ActiveReveal {
  parts: RevealPart[];
  length: number;
  shown: number;
  timer: ReturnType<typeof setTimeout> | null;
  onFinish?: () => void;
}

const CHAR_INTERVAL_MS = 20;
const FAST_THRESHOLD = 140;
const TEXT_NODE = 3;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function textParts(root: Node): RevealPart[] {
  if (root.nodeType === TEXT_NODE) return [{ node: root, text: root.nodeValue ?? "" }];
  return Array.from(root.childNodes).flatMap(textParts);
}

function paint(entry: ActiveReveal): void {
  let rest = entry.shown;
  for (const part of entry.parts) {
    part.node.nodeValue = part.text.slice(0, Math.max(0, rest));
    rest -= part.text.length;
  }
}

export class TypewriterManager {
  private readonly completed = new Set<string>();
  private readonly active = new Map<string, ActiveReveal>();

  bind(key: string, target: Node, animate: boolean, onFinish?: () => void): boolean {
    this.cancel(key);
    const parts = textParts(target);
    const length = parts.reduce((sum, part) => sum + part.text.length, 0);
    if (!animate || this.completed.has(key) || prefersReducedMotion() || length === 0) {
      this.completed.add(key);
      return false;
    }

    const stepSize = length > FAST_THRESHOLD ? 2 : 1;
    const entry: ActiveReveal = { parts, length, shown: Math.min(length, stepSize), timer: null, onFinish };
    this.active.set(key, entry);
    paint(entry);
    if (entry.shown >= entry.length) {
      this.finish(key);
      return false;
    }

    const tick = () => {
      if (this.active.get(key) !== entry) return;
      entry.shown = Math.min(entry.length, entry.shown + stepSize);
      paint(entry);
      if (entry.shown >= entry.length) {
        this.finish(key);
        return;
      }
      entry.timer = setTimeout(tick, CHAR_INTERVAL_MS);
    };
    entry.timer = setTimeout(tick, CHAR_INTERVAL_MS);
    return true;
  }

  isAnimating(key: string): boolean {
    return this.active.has(key);
  }

  revealNow(key: string): boolean {
    const entry = this.active.get(key);
    if (!entry) return false;
    entry.shown = entry.length;
    paint(entry);
    this.finish(key);
    return true;
  }

  revealAll(): void {
    for (const key of [...this.active.keys()]) {
      this.revealNow(key);
    }
  }

  reset(): void {
    this.stopTimers();
    this.completed.clear();
  }

  dispose(): void {
    this.stopTimers();
    this.completed.clear();
  }

  private cancel(key: string): void {
    const entry = this.active.get(key);
    if (!entry) return;
    if (entry.timer !== null) clearTimeout(entry.timer);
    this.active.delete(key);
  }

  private finish(key: string): void {
    const entry = this.active.get(key);
    if (!entry) return;
    if (entry.timer !== null) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    this.active.delete(key);
    this.completed.add(key);
    entry.onFinish?.();
  }

  private stopTimers(): void {
    for (const entry of this.active.values()) {
      if (entry.timer !== null) {
        clearTimeout(entry.timer);
        entry.timer = null;
      }
    }
    this.active.clear();
  }
}
