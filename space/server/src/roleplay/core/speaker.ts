import type { PresentationCharacter } from './presentation';

type Particle = '가' | '이' | '은' | '는' | '의';

const HONORIFICS = ['선생님', '선생', '씨', '군', '양', '님', '짱', '쨩'] as const;
const TEACHER_HONORIFICS: ReadonlySet<string> = new Set(['선생님', '선생']);
const RELATION_WORDS = [
  '어머니', '엄마', '아버지', '아빠', '언니', '누나', '오빠', '형', '동생', '딸', '아들', '친구', '母', '父',
] as const;
const TRAILING_PARENTHETICAL = /\s*[(（]([^()（）]*)[)）]$/u;
const MENTION_PARTICLE = /(?:에게서|한테서|으로부터|에게|한테|에서|께서|으로|하고|이랑|처럼|보다|까지|부터|은|는|이|가|을|를|와|과|의|에|도|만|랑|로|야|아)?/.source;
const MIN_TRIMMED_LENGTH = 2;

export function nameLength(name: string): number {
  return Array.from(name.trim()).length;
}

export function mentionsName(text: string, name: string): boolean {
  const literal = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\p{N}])${literal}${MENTION_PARTICLE}(?![\\p{L}\\p{N}])`, 'iu').test(text);
}

function registeredNames(character: PresentationCharacter): string[] {
  return [character.name, ...(character.aliases ?? [])];
}

function spelling(name: string): string {
  return name.trim().replace(/\s+/gu, ' ').toLowerCase();
}

export function exactSpeakerMatches(
  characters: readonly PresentationCharacter[],
  name: string,
): PresentationCharacter[] {
  const speaker = name.trim().toLowerCase();
  return characters.filter(character => registeredNames(character).some(known => known.trim().toLowerCase() === speaker));
}

function spacedMatches(characters: readonly PresentationCharacter[], name: string): PresentationCharacter[] {
  return characters.filter(character => registeredNames(character).some(known => spelling(known) === name));
}

function splitParentheticals(name: string): { bare: string; asides: string[] } {
  let bare = spelling(name);
  const asides: string[] = [];
  for (let found = TRAILING_PARENTHETICAL.exec(bare); found; found = TRAILING_PARENTHETICAL.exec(bare)) {
    asides.push(found[1]!.trim());
    bare = bare.slice(0, found.index).trimEnd();
  }
  return { bare, asides };
}

function hasFinalConsonant(word: string): boolean | undefined {
  const syllable = word.charCodeAt(word.length - 1) - 0xac00;
  return syllable >= 0 && syllable <= 11171 ? syllable % 28 !== 0 : undefined;
}

function canCarry(stem: string, particle: Particle): boolean {
  if (particle === '의') return true;
  const closed = hasFinalConsonant(stem);
  if (closed === undefined) return false;
  if (particle === '이' || particle === '은') return closed;
  if (particle === '는') return !closed;
  return !closed && (stem.includes(' ') || stem.endsWith('씨'));
}

function withoutParticle(name: string): string[] {
  const particle = (['가', '이', '은', '는', '의'] as const).find(ending => name.endsWith(ending));
  if (!particle) return [];
  const stem = name.slice(0, -particle.length);
  return stem === stem.trimEnd() && canCarry(stem, particle) ? [stem] : [];
}

function honorificReadings(name: string): { stem: string; honorific: string }[] {
  return HONORIFICS.filter(honorific => name.endsWith(honorific))
    .map(honorific => ({ stem: name.slice(0, -honorific.length).trimEnd(), honorific }));
}

function fitsHonorific(character: PresentationCharacter, stem: string, honorific: string): boolean {
  return !TEACHER_HONORIFICS.has(honorific) || stem.includes(' ') ||
    registeredNames(character).some(known => known.includes('선생'));
}

function trimmedMatches(characters: readonly PresentationCharacter[], bare: string): PresentationCharacter[] {
  const stems = [bare, ...withoutParticle(bare)].filter(stem => nameLength(stem) >= MIN_TRIMMED_LENGTH);
  const found = stems.flatMap(stem => [
    ...(stem === bare ? [] : spacedMatches(characters, stem)),
    ...honorificReadings(stem)
      .filter(reading => nameLength(reading.stem) >= MIN_TRIMMED_LENGTH)
      .flatMap(reading => spacedMatches(characters, reading.stem)
        .filter(character => fitsHonorific(character, reading.stem, reading.honorific))),
  ]);
  return [...new Set(found)];
}

function nameTerms(character: PresentationCharacter): string[] {
  return registeredNames(character).flatMap(known => [spelling(known), ...spelling(known).split(' ')]);
}

function pointsElsewhere(
  characters: readonly PresentationCharacter[],
  character: PresentationCharacter,
  aside: string,
): boolean {
  if (/^의(?:\s|$)/u.test(aside)) return true;
  const own = new Set(nameTerms(character));
  const foreign = [
    ...RELATION_WORDS,
    ...characters.flatMap(nameTerms).filter(term => nameLength(term) >= MIN_TRIMMED_LENGTH),
  ];
  return foreign.some(term => !own.has(term) && mentionsName(aside, term));
}

export function findSpeaker(
  characters: readonly PresentationCharacter[],
  name: string,
): PresentationCharacter | undefined {
  const exact = exactSpeakerMatches(characters, name);
  if (exact.length) return exact.length === 1 ? exact[0] : undefined;
  const { bare, asides } = splitParentheticals(name);
  if (nameLength(bare) < MIN_TRIMMED_LENGTH) return undefined;
  const cleaned = spacedMatches(characters, bare);
  const matches = cleaned.length ? cleaned : trimmedMatches(characters, bare);
  const [match, ...rivals] = matches;
  if (!match || rivals.length || asides.some(aside => pointsElsewhere(characters, match, aside))) return undefined;
  return match;
}
