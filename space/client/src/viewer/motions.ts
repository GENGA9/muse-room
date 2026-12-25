// @ts-nocheck
export const MOTION_NAMES = ["nod", "tilt", "talk", "breeze", "jump", "sway", "wiggle", "lookaround", "cheer", "shake", "flinch", "bounce", "droop", "nervous"] as const;
export type MotionName = (typeof MOTION_NAMES)[number];
