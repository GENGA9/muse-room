// @ts-nocheck
import { autoUsage, type AutoUsage, type UsageState } from "./usage-week";

let latest: UsageState | null = null;

export function publishUsageState(state: UsageState): void {
  latest = state;
}

export function latestAutoUsage(): AutoUsage | null {
  return latest ? autoUsage(latest, latest.now) : null;
}

export function latestServerTime(): number {
  return latest?.now ?? Date.now();
}

export function watchUsageReadings<Api extends object>(api: Api): Api {
  return new Proxy(api, {
    get(target, name) {
      const value: unknown = Reflect.get(target, name);
      if (name !== "getUsage" || typeof value !== "function") return value;
      return async (args: unknown) => {
        const state = (await value.call(target, args)) as UsageState;
        publishUsageState(state);
        return state;
      };
    },
  });
}
