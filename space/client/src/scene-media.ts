export interface SceneMediaEntry {
  id: string;
  folder: string;
  manifest: unknown;
  files: Record<string, string>;
  voices?: Record<string, string>;
}

export const sceneMedia: readonly SceneMediaEntry[] = [];
