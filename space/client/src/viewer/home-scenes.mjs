import definitions from "./home-scenes.json" with { type: "json" };

export const HOME_SCENES = definitions;
export const DEFAULT_HOME_SCENE = HOME_SCENES[0];
export const HOME_SCENE_CATALOG = "home-scenes.json";
const FOLDER_NAME = /^\w[\w-]*(\.[\w-]+)*$/;

export function sceneFolder(name, fallback) {
  return typeof name === "string" && FOLDER_NAME.test(name) ? name : fallback;
}

export function resolveHomeScenes(config) {
  const { homeClips, homeScenes } = config ?? {};
  return HOME_SCENES.map((scene) => ({
    ...scene,
    folder: sceneFolder(homeScenes?.[scene.id], scene.id === DEFAULT_HOME_SCENE.id ? sceneFolder(homeClips, scene.folder) : scene.folder),
  }));
}
