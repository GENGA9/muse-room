// @ts-nocheck
export const REST_CLIP = "idle";
export const TALK_CLIP = "talk";
export const STAND_CLIP = "stand";

const SUBSTITUTES: Readonly<Record<string, string>> = {
  stretch: "smile",
  wave: "smile",
  leanin: "wink",
  clap: "smile",
  pat: "smile",
  flustered: "wink",
  pout: "think",
  ribbon: "smile",
};

const STANDING_CLIPS: ReadonlySet<string> = new Set([STAND_CLIP, "twirl", "curtsy", "window"]);

const LARGE_GESTURES: ReadonlySet<string> = new Set(["stretch", "wave", "leanin", "clap", "tea", "twirl", "curtsy", "welcome"]);

export const isLargeGesture = (clip: string): boolean => LARGE_GESTURES.has(clip);

export function needsStanding(name: string, from?: string): boolean {
  return from === STAND_CLIP || STANDING_CLIPS.has(name);
}

export function chooseClip(name: string, available: (clip: string) => boolean): string | null {
  for (const clip of [name, SUBSTITUTES[name], REST_CLIP]) if (clip !== undefined && available(clip)) return clip;
  return null;
}
