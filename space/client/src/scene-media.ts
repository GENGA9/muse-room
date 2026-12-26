export interface SceneMediaEntry {
  id: string;
  folder: string;
  manifest: unknown;
  files: Record<string, string>;
  voices?: Record<string, () => Promise<{ default: string }>>;
}

export const sceneMedia: readonly SceneMediaEntry[] = [];
