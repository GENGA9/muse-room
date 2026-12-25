// @ts-nocheck
import { REST_CLIP } from "./clip-choice";
import type { ActRequest } from "./reactions";
import type { TouchSpot } from "./touch-areas";

export type Patience = "calm" | "flustered" | "pouting";

export interface TouchReactions {
  touch(request: ActRequest, held?: boolean): boolean;
  releaseTouch(): void;
}

const BURST_MS = 2500;
const TAPS_TO_FLUSTER = 4;
const TAPS_TO_POUT = 5;
const FORGIVE_MS = 4000;
const LEAST_GAP_MS = 900;
const MEMORY_MS = 20_000;

const ANSWERS: Readonly<Record<Exclude<TouchSpot, "around">, ActRequest[]>> = {
  head: [{ clip: "smile" }, { clip: "wink" }],
  face: [{ clip: "wink" }, { clip: "smile" }],
  ribbon: [{ clip: "ribbon", line: "ribbon" }, { clip: "smile" }],
  hands: [{ clip: "wave" }, { clip: "smile" }],
  shoes: [{ clip: "legswing" }, { clip: "smile" }],
};
const LONG_PRESS_ANSWERS: ActRequest[] = [{ clip: "leanin", line: "leanin" }, { clip: "smile" }];

export class TouchResponder {
  private taps: number[] = [];
  private mood: Patience = "calm";
  private lastAt = -Infinity;
  private lastClip: string | null = null;
  private quietTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly reactions: TouchReactions,
    private readonly resolve: (clip: string) => string | null,
  ) {}

  get patience(): Patience {
    return this.mood;
  }

  reset(): void {
    this.calmDown();
    this.lastAt = -Infinity;
    this.lastClip = null;
  }

  tap(spot: TouchSpot): void {
    if (spot === "around") return;
    const now = Date.now();
    const counted = this.mood === "calm" ? this.taps.filter((at) => now - at < BURST_MS) : this.taps;
    this.taps = [...counted, now];
    this.watchQuiet();
    if (this.mood === "pouting") return;
    if (this.mood === "calm" && this.taps.length >= TAPS_TO_FLUSTER) return this.become("flustered", { clip: "flustered", line: "flustered" });
    if (this.mood === "flustered") {
      if (this.taps.length >= TAPS_TO_POUT) this.become("pouting", { clip: "pout", line: "pout" });
      return;
    }
    if (now - this.lastAt >= LEAST_GAP_MS) this.answer(ANSWERS[spot]);
  }

  hold(spot: TouchSpot): void {
    if (spot !== "around" && this.mood === "calm") this.answer(spot === "shoes" ? ANSWERS.shoes : LONG_PRESS_ANSWERS);
  }

  rub(): void {
    const forgives = this.mood === "pouting";
    this.calmDown();
    this.perform({ clip: "pat", line: forgives ? "forgive" : "pat" }, true);
  }

  rubEnded(): void {
    this.reactions.releaseTouch();
  }

  private become(mood: Patience, request: ActRequest): void {
    if (!this.perform(request)) return;
    this.mood = mood;
    this.taps = [];
    this.watchQuiet();
  }

  private watchQuiet(): void {
    clearTimeout(this.quietTimer);
    this.quietTimer = setTimeout(
      () => {
        const forgives = this.mood === "pouting";
        this.calmDown();
        if (forgives) this.perform({ clip: "smile", line: "forgive" });
      },
      this.mood === "pouting" ? FORGIVE_MS : BURST_MS,
    );
  }

  private calmDown(): void {
    clearTimeout(this.quietTimer);
    this.mood = "calm";
    this.taps = [];
  }

  private answer(choices: ActRequest[]): void {
    const recent = Date.now() - this.lastAt < MEMORY_MS ? this.lastClip : null;
    const fresh = choices.find(({ clip }) => {
      const shown = this.resolve(clip);
      return shown !== null && shown !== REST_CLIP && shown !== recent;
    });
    this.perform(fresh ?? choices[0]);
  }

  private perform(request: ActRequest, held = false): boolean {
    if (!this.reactions.touch(request, held)) return false;
    this.lastAt = Date.now();
    this.lastClip = this.resolve(request.clip);
    return true;
  }
}
