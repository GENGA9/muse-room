// @ts-nocheck
export type Schedule = (callback: () => void, delayMs: number) => void;
export function createSteadySchedule(): Schedule {
  return (callback, delayMs) => {
    globalThis.setTimeout(callback, delayMs);
  };
}
