// @ts-nocheck
export interface MusicTrack {
  url: string;
  title: string;
  loopStart: number;
  loopEnd: number;
}

export interface RoleplayMusicFiles {
  tracks: Readonly<Record<string, MusicTrack>>;
  backgrounds: Readonly<Record<string, string>>;
  worlds: Readonly<Record<string, string>>;
}

export interface RoleplayArtFiles {
  backgrounds: Readonly<Record<string, string>>;
  portraits: Readonly<Record<string, string>>;
  music?: RoleplayMusicFiles;
}

export interface RoleplayArt {
  background(id: string | null | undefined): string | null;
  portrait(id: string | null | undefined): string | null;
  track?(backgroundId: string | null | undefined, worldId: string | null | undefined): MusicTrack | null;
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

function lookup<Value>(table: Readonly<Record<string, Value>>, id: string | null | undefined): Value | null {
  return id && Object.hasOwn(table, id) ? table[id]! : null;
}

export function createRoleplayArt(files?: Partial<RoleplayArtFiles>): RoleplayArt {
  const backgrounds = files?.backgrounds ?? {};
  const portraits = files?.portraits ?? {};
  const music = files?.music;
  const art: RoleplayArt = {
    background: (id) => lookup(backgrounds, id),
    portrait: (id) => lookup(portraits, id),
  };
  if (!music || Object.keys(music.tracks).length === 0) return art;
  return {
    ...art,
    track: (backgroundId, worldId) =>
      lookup(music.tracks, lookup(music.backgrounds, backgroundId)) ?? lookup(music.tracks, lookup(music.worlds, worldId)),
  };
}
