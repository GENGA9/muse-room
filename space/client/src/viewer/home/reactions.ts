// @ts-nocheck
import type { ExpressionName } from "../expressions";
import { REST_CLIP, TALK_CLIP } from "./clip-choice";
import type { ReactionOrigin } from "./emotion-sounds";
import type { LineGroup } from "./line-book";

export type ActLayer = "touch" | "motion" | "situation" | "self";
export type GazeSide = "left" | "right";
export type Mood = "smile" | "sleep";

export interface ActRequest {
  clip: string;
  line?: LineGroup;
  times?: number;
}

export interface Act extends ActRequest {
  id: number;
  startBy: number;
  held: boolean;
  scripted?: boolean;
  phase: "waiting" | "playing" | "speaking";
}

export interface Wish {
  id: number;
  clip: string;
  once: boolean;
  times?: number;
}

export interface ReactionSigns {
  speaking: boolean;
  thinking: boolean;
  listening: boolean;
  mood: Mood | null;
  gaze: GazeSide | null;
  dozing: boolean;
  acts: Partial<Record<ActLayer, Act>>;
}

export interface ReactionOptions {
  sleepAfterMs: number;
  onChange(wish: Wish): void;
  onActStarted?(act: Act): void;
  isGesturing?(): boolean;
  isScripted?(clip: string): boolean;
}

const LISTEN_MS = 4000;
const MOTION_WAIT_MS = 3000;
const STATE_WISH_ID = 0;
const WINK_CLIP = "wink";

const LAYER_ORIGINS: Readonly<Record<ActLayer, ReactionOrigin>> = {
  touch: "touch",
  motion: "reply",
  situation: "ambient",
  self: "self",
};

const EXPRESSION_MOODS: Partial<Record<ExpressionName, Mood>> = {
  smile: "smile",
  laugh: "smile",
  sleep: "sleep",
};

export type Choice = { act: Act } | { state: string };

export function chooseReaction(signs: ReactionSigns, now: number): Choice {
  const runnable = (act: Act) => act.phase === "playing" || (act.phase === "waiting" && act.startBy >= now);
  const ready = (layer: ActLayer): Choice | null => {
    const act = signs.acts[layer];
    return act && runnable(act) ? { act } : null;
  };
  const scripted = Object.values(signs.acts).find((act) => act.scripted && runnable(act));
  const stillSpeaking = Object.values(signs.acts).find(({ phase }) => phase === "speaking");
  const state = (active: unknown, name: string): Choice | null => (active ? { state: name } : null);
  return (
    state(signs.speaking, TALK_CLIP) ??
    (scripted ? { act: scripted } : null) ??
    ready("touch") ??
    state(signs.thinking, "think") ??
    state(signs.listening, "listen") ??
    ready("motion") ??
    (stillSpeaking ? { act: stillSpeaking } : null) ??
    ready("situation") ??
    ready("self") ??
    state(signs.mood, signs.mood!) ??
    state(signs.gaze, `look-${signs.gaze}`) ??
    state(signs.dozing, "sleep") ?? { state: REST_CLIP }
  );
}

function wishFor(choice: Choice, mood: Mood | null): Wish {
  if ("state" in choice) return { id: STATE_WISH_ID, clip: choice.state, once: false };
  const { id, clip, held, phase, times } = choice.act;
  if (phase === "speaking") return { id: STATE_WISH_ID, clip: mood ?? REST_CLIP, once: false };
  return { id, clip, once: !held, ...(times !== undefined && { times }) };
}

export class ReactionState {
  private readonly signs: ReactionSigns = {
    speaking: false,
    thinking: false,
    listening: false,
    mood: null,
    gaze: null,
    dozing: false,
    acts: {},
  };
  private shown: Wish = { id: STATE_WISH_ID, clip: REST_CLIP, once: false };
  private shownOrigin: ReactionOrigin = "ambient";
  private lastActId = STATE_WISH_ID;
  private spokenActId = STATE_WISH_ID;
  private thinkingSince = 0;
  private lastStirAt = Date.now();
  private thinkTimer: ReturnType<typeof setTimeout> | undefined;
  private listenTimer: ReturnType<typeof setTimeout> | undefined;
  private busy = false;
  private stale = false;

  constructor(private readonly options: ReactionOptions) {
    if (options.sleepAfterMs > 0) this.watchForSleep(options.sleepAfterMs);
  }

  get speaking(): boolean {
    return this.signs.speaking;
  }

  get current(): Wish {
    return this.shown;
  }

  get origin(): ReactionOrigin {
    return this.shownOrigin;
  }

  get calm(): boolean {
    const choice = chooseReaction(this.signs, Date.now());
    return "state" in choice && (choice.state === REST_CLIP || choice.state.startsWith("look-"));
  }

  together(changes: () => void): void {
    if (this.busy) return changes();
    const now = Date.now();
    this.busy = true;
    try {
      changes();
    } finally {
      this.busy = false;
      this.update({}, now);
    }
  }

  setSpeaking(speaking: boolean): void {
    const { motion } = this.signs.acts;
    if (speaking !== this.signs.speaking && motion?.phase === "waiting") {
      motion.startBy = speaking ? Infinity : Date.now() + MOTION_WAIT_MS;
    }
    this.wakeWith({ speaking });
  }

  touch(request: ActRequest, held = false): boolean {
    const performing = Object.values(this.signs.acts).some((act) => act.scripted && act.phase === "playing");
    if (this.signs.speaking || performing || this.options.isGesturing?.()) {
      this.stir();
      return false;
    }
    this.request("touch", request, 0, held);
    return true;
  }

  releaseTouch(): void {
    const { touch } = this.signs.acts;
    if (!touch?.held) return;
    touch.held = false;
    this.update({});
  }

  moveFor(request: ActRequest): void {
    this.request("motion", request, this.signs.speaking ? Infinity : MOTION_WAIT_MS);
  }

  cancelMotion(): void {
    if (this.signs.acts.motion?.clip === WINK_CLIP) return;
    delete this.signs.acts.motion;
    this.update({});
  }

  greet(request: ActRequest, waitMs: number): void {
    this.request("situation", request, waitMs);
  }

  moveAlone(request: ActRequest): void {
    const now = Date.now();
    this.place("self", request, now, false);
    this.update({}, now);
  }

  clipEnded(id: number): void {
    const layer = this.layerOf(id);
    if (!layer) return;
    if (this.spokenActId === id) this.signs.acts[layer]!.phase = "speaking";
    else delete this.signs.acts[layer];
    this.update({});
  }

  lineStarted(id: number): void {
    this.spokenActId = id;
  }

  lineEnded(id: number): void {
    if (this.spokenActId !== id) return;
    this.spokenActId = STATE_WISH_ID;
    const layer = this.layerOf(id);
    if (!layer || this.signs.acts[layer]!.phase !== "speaking") return;
    delete this.signs.acts[layer];
    this.update({});
  }

  dropScripted(): void {
    for (const layer of Object.keys(this.signs.acts) as ActLayer[]) {
      if (this.signs.acts[layer]!.scripted) delete this.signs.acts[layer];
    }
    this.update({});
  }

  dropActs(): void {
    this.signs.acts = {};
    this.update({});
  }

  think(since: number, seconds: number): void {
    clearTimeout(this.thinkTimer);
    this.thinkingSince = since;
    this.thinkTimer = setTimeout(() => this.update({ thinking: false }), seconds * 1000);
    this.update({ thinking: true });
  }

  answered(at: number): void {
    if (at < this.thinkingSince) return;
    clearTimeout(this.thinkTimer);
    this.update({ thinking: false });
  }

  typed(): void {
    clearTimeout(this.listenTimer);
    this.listenTimer = setTimeout(() => this.update({ listening: false }), LISTEN_MS);
    this.wakeWith({ listening: true });
  }

  express(expression: ExpressionName): void {
    this.together(() => {
      this.update({ mood: EXPRESSION_MOODS[expression] ?? null });
      const { motion } = this.signs.acts;
      if (expression === "wink") this.moveFor({ clip: WINK_CLIP });
      else if (motion?.clip === WINK_CLIP && motion.phase === "waiting") delete this.signs.acts.motion;
    });
  }

  look(gaze: GazeSide | null): void {
    this.update({ gaze });
  }

  stir(): boolean {
    const dozed = this.signs.dozing;
    this.wakeWith({});
    return dozed;
  }

  private request(layer: ActLayer, request: ActRequest, waitMs: number, held = false): void {
    const now = Date.now();
    this.place(layer, request, now + waitMs, held);
    this.wakeWith({}, now);
  }

  private place(layer: ActLayer, { clip, line, times }: ActRequest, startBy: number, held: boolean): void {
    const scripted = this.options.isScripted?.(clip) || undefined;
    this.signs.acts[layer] = { id: ++this.lastActId, clip, line, times, held, startBy, scripted, phase: "waiting" };
  }

  private layerOf(id: number): ActLayer | undefined {
    return (Object.keys(this.signs.acts) as ActLayer[]).find((layer) => this.signs.acts[layer]?.id === id);
  }

  private wakeWith(changed: Partial<ReactionSigns>, now = Date.now()): void {
    this.lastStirAt = now;
    this.update({ ...changed, dozing: false }, now);
  }

  private watchForSleep(sleepAfterMs: number): void {
    const check = () => {
      const quietMs = Date.now() - this.lastStirAt;
      if (quietMs >= sleepAfterMs) this.update({ dozing: true });
      setTimeout(check, quietMs >= sleepAfterMs ? sleepAfterMs : sleepAfterMs - quietMs);
    };
    setTimeout(check, sleepAfterMs);
  }

  private update(changed: Partial<ReactionSigns>, now = Date.now()): void {
    Object.assign(this.signs, changed);
    this.stale = true;
    if (this.busy) return;
    this.busy = true;
    try {
      while (this.stale) {
        this.stale = false;
        this.settle(now);
      }
    } finally {
      this.busy = false;
    }
  }

  private settle(now: number): void {
    const choice = chooseReaction(this.signs, now);
    const chosen = "act" in choice ? choice.act : null;
    this.dropOutdone(chosen, now);
    const starting = chosen?.phase === "waiting";
    if (starting) chosen.phase = "playing";
    const wish = wishFor(choice, this.signs.mood);
    const { shown } = this;
    this.shown = wish;
    this.shownOrigin = this.originOf(choice);
    if (starting) this.options.onActStarted?.(chosen);
    if (wish.id !== shown.id || wish.clip !== shown.clip || wish.once !== shown.once) this.options.onChange(wish);
  }

  private originOf(choice: Choice): ReactionOrigin {
    if ("act" in choice) {
      const layer = this.layerOf(choice.act.id);
      return choice.act.phase !== "speaking" && layer ? LAYER_ORIGINS[layer] : "reply";
    }
    return choice.state === TALK_CLIP || choice.state === this.signs.mood ? "reply" : "ambient";
  }

  private dropOutdone(chosen: Act | null, now: number): void {
    const { acts } = this.signs;
    for (const layer of Object.keys(acts) as ActLayer[]) {
      const act = acts[layer]!;
      if (act !== chosen && (act.phase !== "waiting" || act.startBy < now)) delete acts[layer];
    }
  }
}
