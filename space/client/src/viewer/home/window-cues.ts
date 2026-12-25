// @ts-nocheck
import type { Cue } from "../cue/schema";

export function windowCues(
  apps: ReadonlyMap<string, Promise<boolean>>,
  open: (id: string) => void,
  reportError: (id: string, error: unknown) => void,
): (cue: Cue, isSnapshot: boolean) => void {
  const seen = new Set<string>();
  return (cue, isSnapshot) => {
    if (seen.has(cue.id)) return;
    seen.add(cue.id);
    if (isSnapshot || !cue.window) return;
    const id = cue.window.open;
    void apps.get(id)?.then((registered) => {
      if (registered) open(id);
    }).catch((error) => reportError(id, error));
  };
}
