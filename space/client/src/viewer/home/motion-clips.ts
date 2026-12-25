// @ts-nocheck
import type { MotionName } from "../motions";
import type { ActRequest } from "./reactions";

export interface MotionReactions {
  moveFor(request: ActRequest): void;
  cancelMotion(): void;
}

const MOTION_CLIPS: Partial<Record<MotionName, string>> = {
  cheer: "clap",
  wiggle: "twirl",
  jump: "stretch",
  lookaround: "window",
  sway: "curtsy",
};

export function followMotion(reactions: MotionReactions, name: MotionName): void {
  const clip = MOTION_CLIPS[name];
  if (clip) reactions.moveFor({ clip });
  else reactions.cancelMotion();
}
