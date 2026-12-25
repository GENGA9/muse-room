// @ts-nocheck
import { AUTONOMY_LEVELS, type AutonomyLevel } from "./autonomy";
import { isRecord } from "./storage";

export interface ReactionSettings {
  touch: boolean;
  lineVoice: boolean;
  autonomy: AutonomyLevel;
}

export function parseReactionSettings(stored: unknown): ReactionSettings {
  const { touch, lineVoice, autonomy } = isRecord(stored) ? stored : {};
  return {
    touch: touch !== false,
    lineVoice: lineVoice !== false,
    autonomy: AUTONOMY_LEVELS.find((level) => level === autonomy) ?? "some",
  };
}
