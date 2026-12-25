// @ts-nocheck
export const SHELF_LIMIT_BYTES = 46_000_000;
export const AHEAD_LIMIT_BYTES = 36_000_000;

export interface ShelfItem<Key> {
  key: Key;
  bytes: number;
  kept: boolean;
  basic: boolean;
  usedAt: number;
}

export function chooseReleases<Key>(items: readonly ShelfItem<Key>[], limit: number): Key[] | null {
  let bytes = items.reduce((sum, item) => sum + item.bytes, 0);
  const releases: Key[] = [];
  const loose = items
    .filter((item) => !item.kept && item.bytes > 0)
    .sort((one, other) => Number(one.basic) - Number(other.basic) || one.usedAt - other.usedAt);
  for (const item of loose) {
    if (bytes <= limit) break;
    bytes -= item.bytes;
    releases.push(item.key);
  }
  return bytes <= limit ? releases : null;
}
