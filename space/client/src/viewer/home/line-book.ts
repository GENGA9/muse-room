// @ts-nocheck
export const LINE_GROUPS = [
  "morning",
  "day",
  "evening",
  "night",
  "again",
  "back",
  "wake",
  "todo",
  "chat",
  "pat",
  "ribbon",
  "leanin",
  "flustered",
  "pout",
  "forgive",
] as const;
export type LineGroup = (typeof LINE_GROUPS)[number];

export interface HomeLine {
  id: string;
  group: string;
  ko: string;
  ja: string;
  seed: number;
}

const REST_MS: Partial<Record<LineGroup, number>> = {
  todo: 15_000,
  chat: 600_000,
  pat: 20_000,
  ribbon: 20_000,
  leanin: 20_000,
};

export const restMs = (group: LineGroup): number => REST_MS[group] ?? 0;

export class LineBook {
  private readonly lastIds = new Map<LineGroup, string>();
  private readonly lastTimes = new Map<LineGroup, number>();

  constructor(
    private readonly lines: readonly HomeLine[],
    private readonly random: () => number = Math.random,
  ) {}

  next(group: LineGroup): HomeLine | null {
    const now = Date.now();
    if (now - (this.lastTimes.get(group) ?? -Infinity) < restMs(group)) return null;
    const lines = this.lines.filter((line) => line.group === group);
    const others = lines.filter(({ id }) => id !== this.lastIds.get(group));
    const choices = others.length > 0 ? others : lines;
    if (choices.length === 0) return null;
    const line = choices[Math.floor(this.random() * choices.length)];
    this.lastIds.set(group, line.id);
    this.lastTimes.set(group, now);
    return line;
  }
}
