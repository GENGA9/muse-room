// @ts-nocheck
import { isRecord } from "./storage";

export type HistoryPort = Pick<History, "state" | "pushState" | "back">;

export interface BackTrap {
  sync(): void;
  popped(): void;
}

const MARK = "museChat";

export function createBackTrap(history: HistoryPort, wanted: () => boolean, close: () => void): BackTrap {
  let returning = false;
  const marked = () => isRecord(history.state) && history.state[MARK] === true;
  const sync = () => {
    if (returning) return;
    if (wanted()) {
      if (!marked()) history.pushState({ ...(isRecord(history.state) && history.state), [MARK]: true }, "");
    } else if (marked()) {
      returning = true;
      history.back();
    }
  };
  return {
    sync,
    popped() {
      if (returning) {
        returning = false;
        sync();
      } else if (!marked() && wanted()) close();
      else sync();
    },
  };
}
