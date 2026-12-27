import type { WorldPresentation } from './presentation';
import type { RoleplayWorld } from './world';

export type CardVersion = readonly [content: string, pictures: string];
export type CardHistory = Readonly<Record<string, readonly CardVersion[]>>;

const FIRST_SEED = 0x2f6b1d35;
const SECOND_SEED = 0x51ed270b;

function sortedKeys(_key: string, value: unknown): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).sort(([left], [right]) => (left < right ? -1 : 1)));
}

function mixed(text: string, seed: number): string {
  let high = 0xdeadbeef ^ seed;
  let low = 0x41c6ce57 ^ seed;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    high = Math.imul(high ^ code, 2654435761);
    low = Math.imul(low ^ code, 1597334677);
  }
  high = Math.imul(high ^ (high >>> 16), 2246822507) ^ Math.imul(low ^ (low >>> 13), 3266489909);
  low = Math.imul(low ^ (low >>> 16), 2246822507) ^ Math.imul(high ^ (high >>> 13), 3266489909);
  return [high, low].map(part => (part >>> 0).toString(16).padStart(8, '0')).join('');
}

function fingerprintOf(value: unknown): string {
  const text = JSON.stringify(value, sortedKeys);
  return mixed(text, FIRST_SEED) + mixed(text, SECOND_SEED);
}

export type CardContent = Pick<RoleplayWorld, 'definition' | 'openings' | 'tags'>;

export function contentFingerprint({ definition, openings, tags }: CardContent): string {
  const { id, avatar, ...written } = definition;
  return fingerprintOf({
    written,
    tags,
    openings: openings.map(({ id: opening, title, segments, choices, initialValues }) =>
      ({ id: opening, title, segments, choices, initialValues })),
  });
}

export function pictureFingerprint(presentation: WorldPresentation | undefined): string {
  return fingerprintOf(presentation ?? {});
}

export function cardVersion(world: RoleplayWorld): CardVersion {
  return [contentFingerprint(world), pictureFingerprint(world.presentation)];
}
