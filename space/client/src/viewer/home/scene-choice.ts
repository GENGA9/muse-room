import { DEFAULT_HOME_SCENE, HOME_SCENES, HOME_SCENE_CATALOG, sceneFolder } from "../home-scenes.mjs";
import { parseManifest, type ClipManifest } from "./clip-manifest";
import { isRecord } from "./storage";

export const HOME_SCENE_KEY = "muse.home.scene";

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
  return query.get("scene") ?? (typeof remembered === "string" ? remembered : DEFAULT_HOME_SCENE.id);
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
    const source = catalog.get(id);
    if (source) {
      const ready = await this.host.show(id, source, signal);
      if (signal.aborted) return;
      if (ready) return this.host.selected(id);
      this.host.unavailable(id);
    }
    const close = DEFAULT_HOME_SCENE.id;
    const fallback = id === close ? undefined : catalog.get(close);
    if (!(await this.host.show(close, fallback, signal)) && !signal.aborted) {
      this.host.unavailable(close);
      await this.host.show(close, undefined, signal);
    }
    if (!signal.aborted) this.host.selected(close, id === close ? undefined : id);
  }

  cancel(): void {
    this.request?.abort();
  }
}
