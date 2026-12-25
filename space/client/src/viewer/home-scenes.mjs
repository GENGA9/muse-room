import definitions from "./home-scenes.json" with { type: "json" };

export const HOME_SCENES = definitions;
export const VISIBLE_HOME_SCENES = HOME_SCENES.filter(({ legacy }) => !legacy);
export const CLOSE_HOME_SCENE = HOME_SCENES.find(({ id }) => id === "close") ?? HOME_SCENES[0];
export const DEFAULT_HOME_SCENE = HOME_SCENES.find(({ id }) => id === "seated") ?? HOME_SCENES[0];
export const HOME_SCENE_CATALOG = "home-scenes.json";
const FOLDER_NAME = /^\w[\w-]*(\.[\w-]+)*$/;

export function isLegacyHomeScene(id) {
  return HOME_SCENES.some((scene) => scene.id === id && scene.legacy === true);
}

export function sceneFolder(name, fallback) {
  return typeof name === "string" && FOLDER_NAME.test(name) ? name : fallback;
}

export function resolveHomeScenes(config) {
  const { homeClips, homeScenes } = config ?? {};
  return HOME_SCENES.map((scene) => ({
    ...scene,
    folder: sceneFolder(
      homeScenes?.[scene.id],
      scene.id === CLOSE_HOME_SCENE.id ? sceneFolder(homeClips, scene.folder) : scene.folder,
    ),
  }));
}
