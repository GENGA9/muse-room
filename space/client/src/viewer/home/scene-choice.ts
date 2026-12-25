// @ts-nocheck
import { DEFAULT_HOME_SCENE, HOME_SCENES, HOME_SCENE_CATALOG, sceneFolder, VISIBLE_HOME_SCENES } from "../home-scenes.mjs";
import { parseManifest, type ClipManifest } from "./clip-manifest";
import { isRecord } from "./storage";

export const HOME_SCENE_KEY = "muse.home.scene";

const RENAMED_IN_STORAGE: Readonly<Record<string, string>> = { prone: "prone-v2" };

export function savedSceneName(id: string): string {
  return RENAMED_IN_STORAGE[id] ?? id;
}

export interface SceneSource {
  folder: string;
  manifest: ClipManifest;
  files?: ReadonlyMap<string, string>;
}

export type FileAddress = (file: string) => string;

export function sceneFileAddress({ folder, files }: SceneSource, pageUrl: string): FileAddress {
  if (files) return (file) => new URL(files.get(file) ?? `missing-${file}`, pageUrl).href;
  const clipsUrl = new URL(`home-clips/${folder}/`, pageUrl).href;
  return (file) => new URL(file, clipsUrl).href;
}

export type SceneCatalog = ReadonlyMap<string, SceneSource>;

export async function loadSceneCatalog(): Promise<SceneCatalog> {
  const catalog = new Map<string, SceneSource>();
  try {
    const response = await fetch(HOME_SCENE_CATALOG, { cache: "no-store" });
    if (!response.ok) return catalog;
    const entries: unknown = await response.json();
    if (!Array.isArray(entries)) return catalog;
    for (const entry of entries) {
      if (!isRecord(entry) || !HOME_SCENES.some(({ id }) => id === entry.id)) continue;
      const folder = sceneFolder(entry.folder, "");
      if (typeof entry.id !== "string" || !folder || !entry.manifest) continue;
      try {
        catalog.set(entry.id, { folder, manifest: parseManifest(entry.manifest) });
      } catch {
      }
    }
  } catch {
  }
  return catalog;
}

export function requestedScene(query: URLSearchParams, remembered: unknown): string {
  const direct = query.get("scene");
  if (direct) return direct;
  const chosen = VISIBLE_HOME_SCENES.find(({ id }) => savedSceneName(id) === remembered);
  return (chosen ?? DEFAULT_HOME_SCENE).id;
}

export class SceneChoice {
  private request: AbortController | null = null;

  constructor(private readonly host: {
    show(id: string, source: SceneSource | undefined, signal: AbortSignal): Promise<boolean>;
    selected(id: string, unavailable?: string): void;
    unavailable(id: string): void;
  }) {}

  async choose(id: string, catalog: SceneCatalog): Promise<void> {
    this.request?.abort();
    const { signal } = (this.request = new AbortController());
    const defaultId = DEFAULT_HOME_SCENE.id;
    const candidates = [id, defaultId, ...HOME_SCENES.map((scene) => scene.id)].filter(
      (candidate, index, list) => list.indexOf(candidate) === index,
    );
    for (const candidate of candidates) {
      const source = catalog.get(candidate);
      if (!source) continue;
      const ready = await this.host.show(candidate, source, signal);
      if (signal.aborted) return;
      if (ready) {
        if (candidate === id) this.host.selected(candidate);
        else this.host.selected(candidate, id);
        return;
      }
      this.host.unavailable(candidate);
    }
    await this.host.show(defaultId, undefined, signal);
    if (!signal.aborted) this.host.selected(defaultId, id === defaultId ? undefined : id);
  }

  cancel(): void {
    this.request?.abort();
  }
}
