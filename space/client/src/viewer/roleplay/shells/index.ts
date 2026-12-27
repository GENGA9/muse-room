// @ts-nocheck
import type { PanelShell } from "../contract";
import { createCommonShell } from "./common";
import { createFridgeShell } from "./fridge";
import { createPartyMastheadShell } from "./party-masthead";
import { createPhotoStripShell } from "./photo-strip";
import { createTerminalShell } from "./terminal";
import type { ShellFactory } from "./types";

const DEDICATED_SHELLS: Partial<Record<PanelShell, ShellFactory>> = {
  terminal: createTerminalShell,
  fridge: createFridgeShell,
  "photo-strip": createPhotoStripShell,
  "party-masthead": createPartyMastheadShell,
};

export function shellFactoryFor(name: PanelShell): ShellFactory {
  return Object.hasOwn(DEDICATED_SHELLS, name) ? DEDICATED_SHELLS[name]! : createCommonShell;
}
