// @ts-nocheck
export interface RoomCoverState {
  phone: boolean;
  fullWindowOpen: boolean;
  roleplayOpen: boolean;
  roleplayImmersive: boolean;
}

const FULL_SCREEN_WINDOWS = ["chat", "todo", "notice", "settings", "usage", "roleplay", "drawing"] as const;

export type FullScreenWindow = (typeof FULL_SCREEN_WINDOWS)[number];

export function topFullScreenWindow(openIds: Iterable<string>): FullScreenWindow | null {
  return [...openIds].flatMap((id) => FULL_SCREEN_WINDOWS.find((name) => name === id) ?? []).at(-1) ?? null;
}

export function roomCovered({ phone, fullWindowOpen, roleplayOpen, roleplayImmersive }: RoomCoverState): boolean {
  if (phone) return fullWindowOpen;
  return roleplayOpen && roleplayImmersive;
}
