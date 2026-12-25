// @ts-nocheck
import { chooseClip, isLargeGesture, needsStanding, REST_CLIP, STAND_CLIP, TALK_CLIP } from "./clip-choice";
import type { Clip } from "./clip-manifest";
import type { Wish } from "./reactions";

export type ClipPart = "enter" | "main" | "exit";

export interface ClipStep {
  clip: string;
  part: ClipPart;
  once: boolean;
}

export interface ClipSceneEvents {
  mayPlay?(clip: string): boolean;
  onStep(step: ClipStep | null): void;
  onWishEnded(id: number): void;
}

const REST_WISH: Wish = { id: 0, clip: REST_CLIP, once: false };

export class ClipScene {
  private readonly parts: Map<string, Set<ClipPart>>;
  private readonly standingClips: ReadonlySet<string>;
  private wish = REST_WISH;
  private step: ClipStep | null = null;
  private finished = false;
  private lapsLeft = 1;

  constructor(
    clips: ReadonlyMap<string, Clip>,
    private readonly events: ClipSceneEvents,
  ) {
    this.parts = new Map(
      [...clips].map(([name, { enter, exit }]) => [
        name,
        new Set<ClipPart>(["main", ...(enter ? (["enter"] as const) : []), ...(exit ? (["exit"] as const) : [])]),
      ]),
    );
    this.standingClips = new Set([...clips].filter(([name, { from }]) => needsStanding(name, from)).map(([name]) => name));
  }

  get current(): ClipStep | null {
    return this.step;
  }

  get standing(): boolean {
    return this.step !== null && this.standingClips.has(this.step.clip);
  }

  get gesturing(): boolean {
    return this.step !== null && !this.finished && isLargeGesture(this.step.clip);
  }

  resolve(name: string): string | null {
    return chooseClip(name, (clip) => this.canPlay(clip));
  }

  canPlay(clip: string): boolean {
    return this.has(clip) && (this.events.mayPlay?.(clip) ?? true);
  }

  has(clip: string): boolean {
    return this.parts.has(clip) && (!this.standingClips.has(clip) || this.parts.has(STAND_CLIP));
  }

  react(wish: Wish): void {
    if (wish.id !== this.wish.id) this.lapsLeft = wish.times ?? 1;
    this.wish = wish;
    if (this.nothingToShow()) this.events.onWishEnded(wish.id);
    else this.follow();
  }

  stepEnded(step: ClipStep): void {
    if (step !== this.step) return;
    if (step.part === "enter") return this.arrive(step.clip);
    if (step.part === "exit") return this.move(this.entrance());
    if (!step.once) return this.move(this.mainOf(step.clip));
    if (this.isLingering(step)) return this.sitDown(step.clip);
    if (--this.lapsLeft > 0) return this.move(this.mainOf(step.clip));
    this.finished = true;
    this.events.onWishEnded(this.wish.id);
  }

  partLost(clip: string, part: ClipPart): void {
    if (part === "main") this.parts.delete(clip);
    else this.parts.get(clip)?.delete(part);
    const wasShown = this.step?.clip === clip && !this.parts.get(clip)?.has(this.step.part);
    if (wasShown) this.finished = false;
    if (this.nothingToShow()) return this.events.onWishEnded(this.wish.id);
    if (wasShown) this.move(this.entrance());
    else this.follow();
  }

  private nothingToShow(): boolean {
    const target = this.resolve(this.wish.clip);
    return this.wish.once && (target === null || target === REST_CLIP);
  }

  private follow(): void {
    const { step } = this;
    const target = this.resolve(this.wish.clip);
    if (!step || target === null || target === TALK_CLIP) {
      if (!step || step.clip !== target || step.part === "exit") this.move(this.entrance(false));
      return;
    }
    if (step.clip === target) return this.stayWith(step);
    if (step.part === "exit") return;
    if (this.standing && this.standingClips.has(target)) {
      if (step.part !== "enter") this.move(this.mainOf(target));
      return;
    }
    if (this.standing && this.finished && target === REST_CLIP) return this.move({ clip: STAND_CLIP, part: "main", once: true });
    if (step.part === "enter") return this.move(this.entrance());
    this.sitDown(this.standing ? STAND_CLIP : step.clip);
  }

  private stayWith(step: ClipStep): void {
    if (step.part === "enter") return;
    if (step.part === "exit" || this.finished || step.once !== this.wish.once) this.move(this.mainOf(step.clip));
  }

  private isLingering({ clip }: ClipStep): boolean {
    return clip === STAND_CLIP && this.resolve(this.wish.clip) !== STAND_CLIP;
  }

  private arrive(clip: string): void {
    const target = this.resolve(this.wish.clip);
    const goesOn = clip === STAND_CLIP && target !== null && this.standingClips.has(target);
    this.move(this.mainOf(goesOn ? target : clip));
  }

  private sitDown(clip: string): void {
    this.move(this.parts.get(clip)?.has("exit") ? { clip, part: "exit", once: true } : this.entrance());
  }

  private entrance(standing = this.standing && this.step?.part !== "exit"): ClipStep | null {
    const target = this.resolve(this.wish.clip);
    if (target === null) return null;
    const door = this.standingClips.has(target) ? STAND_CLIP : target;
    const opens = this.parts.get(door)?.has("enter") && !(standing && door === STAND_CLIP);
    return opens ? { clip: door, part: "enter", once: true } : this.mainOf(target);
  }

  private mainOf(clip: string): ClipStep {
    return { clip, part: "main", once: this.wish.once };
  }

  private move(step: ClipStep | null): void {
    this.step = step;
    this.finished = false;
    this.events.onStep(step);
  }
}
