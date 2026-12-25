export interface HomeScene {
  id: string;
  name: string;
  folder: string;
  mode: string;
  legacy?: boolean;
}

export const HOME_SCENES: readonly HomeScene[];
export const VISIBLE_HOME_SCENES: readonly HomeScene[];
export const CLOSE_HOME_SCENE: HomeScene;
export const DEFAULT_HOME_SCENE: HomeScene;
export const HOME_SCENE_CATALOG: string;
export function isLegacyHomeScene(id: unknown): boolean;
export function sceneFolder(name: unknown, fallback: string): string;
export function resolveHomeScenes(config: unknown): HomeScene[];
