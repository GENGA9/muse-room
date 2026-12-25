// @ts-nocheck
export interface RoleplayArtFiles {
  backgrounds: Readonly<Record<string, string>>;
  portraits: Readonly<Record<string, string>>;
}

export interface RoleplayArt {
  background(id: string | null | undefined): string | null;
  portrait(id: string | null | undefined): string | null;
}

const ART_FILE_NAME = /([^/\\]+)\.webp(?:\?[^/\\]*)?$/;

export function artFilesById(modules: Readonly<Record<string, string>>): Record<string, string> {
  const byId: Record<string, string> = {};
  for (const [path, url] of Object.entries(modules)) {
    const id = ART_FILE_NAME.exec(path)?.[1];
    if (id) byId[id] = url;
  }
  return byId;
}

function lookup(table: Readonly<Record<string, string>>, id: string | null | undefined): string | null {
  return id && Object.hasOwn(table, id) ? table[id]! : null;
}

export function createRoleplayArt(files?: Partial<RoleplayArtFiles>): RoleplayArt {
  const backgrounds = files?.backgrounds ?? {};
  const portraits = files?.portraits ?? {};
  return {
    background: (id) => lookup(backgrounds, id),
    portrait: (id) => lookup(portraits, id),
  };
}
