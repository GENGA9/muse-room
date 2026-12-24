export interface HomeScene {
  id: string;
  name: string;
  folder: string;
  mode: string;
}

export const HOME_SCENES: readonly HomeScene[];
export const DEFAULT_HOME_SCENE: HomeScene;
export const HOME_SCENE_CATALOG: string;
export function sceneFolder(name: unknown, fallback: string): string;
export function resolveHomeScenes(config: unknown): HomeScene[];
