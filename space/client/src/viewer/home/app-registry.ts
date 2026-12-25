// @ts-nocheck
import type { AppDataClient } from "./app-data";
import type { WindowSpot } from "./window-layout";

export interface HomeAppContext {
  data: AppDataClient;
  showCount(count: number): void;
  notify(text: string): void;
  sendToMuse(text: string): Promise<void>;
  isOpen(): boolean;
}

export interface HomeApp {
  id: string;
  title: string;
  icon: Element;
  menuOrder: number;
  firstSpot: WindowSpot;
  content: HTMLElement;
  onOpen(): void | Promise<void>;
}

export type HomeAppFactory = (context: HomeAppContext) => HomeApp | Promise<HomeApp>;
export type HomeAppLoader = () => Promise<HomeAppFactory>;

export function registerHomeApps(
  _contextFor: (id: string) => HomeAppContext,
  _register: (app: HomeApp) => void,
  _reportError: (id: string, error: unknown) => void,
  _loaders?: Record<string, HomeAppLoader>,
): ReadonlyMap<string, Promise<boolean>> {
  return new Map();
}
