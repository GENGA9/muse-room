// @ts-nocheck
export interface RoomCoverState {
  phone: boolean;
  fullWindowOpen: boolean;
  roleplayOpen: boolean;
  roleplayImmersive: boolean;
}

export function roomCovered({ phone, fullWindowOpen, roleplayOpen, roleplayImmersive }: RoomCoverState): boolean {
  if (phone) return fullWindowOpen;
  return roleplayOpen && roleplayImmersive;
}
