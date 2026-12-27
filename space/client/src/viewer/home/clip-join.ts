// @ts-nocheck
import { byteText } from "./byte-text";

export interface PartSpan {
  from: number;
  to: number;
}

export interface JoinedClip {
  file: Blob;
  spans: PartSpan[];
}

interface Box {
  type: string;
  body: Uint8Array<ArrayBuffer>;
}

interface Place {
  type: string;
  start: number;
  body: number;
  end: number;
}

interface Track {
  moov: Uint8Array<ArrayBuffer>;
  ftyp: Uint8Array<ArrayBuffer>;
  description: string;
  movieScale: number;
  mediaScale: number;
  mediaLength: number;
  runs: [count: number, ticks: number][];
  keys: number[];
  sizes: number[];
  chunks: [firstChunk: number, samples: number, description: number][];
  offsets: number[];
  film: Blob;
}

const HEADER_BYTES = 8;
const FULL_BOX_BYTES = 4;
const LONGEST_BOX_HEADER = 4_000_000;
const CONTAINERS: ReadonlySet<string> = new Set(["moov", "trak", "edts", "mdia", "minf", "stbl"]);
const UNSUPPORTED: readonly string[] = ["ctts", "co64", "cslg", "sbgp", "mvex"];

class Unjoinable extends Error {}

function demand(holds: boolean, reason: string): asserts holds {
  if (!holds) throw new Unjoinable(reason);
}

const viewOf = (bytes: Uint8Array): DataView => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

function listBoxes(bytes: Uint8Array<ArrayBuffer>): Box[] {
  const boxes: Box[] = [];
  const view = viewOf(bytes);
  for (let at = 0; at + HEADER_BYTES <= bytes.length; ) {
    const size = view.getUint32(at);
    demand(size >= HEADER_BYTES && at + size <= bytes.length, "box size");
    boxes.push({ type: byteText(bytes.subarray(at + 4, at + HEADER_BYTES)), body: bytes.subarray(at + HEADER_BYTES, at + size) });
    at += size;
  }
  return boxes;
}

function makeBox(type: string, ...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const size = parts.reduce((sum, { length }) => sum + length, HEADER_BYTES);
  const box = new Uint8Array(size);
  viewOf(box).setUint32(0, size);
  for (let index = 0; index < 4; index++) box[4 + index] = type.charCodeAt(index);
  let at = HEADER_BYTES;
  for (const part of parts) {
    box.set(part, at);
    at += part.length;
  }
  return box;
}

function table(...numbers: number[]): Uint8Array {
  const bytes = new Uint8Array(numbers.length * 4);
  const view = viewOf(bytes);
  numbers.forEach((value, index) => view.setUint32(index * 4, value));
  return bytes;
}

function rows(body: Uint8Array, columns: number): number[][] {
  const view = viewOf(body);
  const count = view.getUint32(FULL_BOX_BYTES);
  const from = FULL_BOX_BYTES + 4;
  demand(from + count * columns * 4 <= body.length, "table length");
  return Array.from({ length: count }, (_, row) => Array.from({ length: columns }, (_, column) => view.getUint32(from + (row * columns + column) * 4)));
}

function findBox(bytes: Uint8Array<ArrayBuffer>, ...path: string[]): Uint8Array<ArrayBuffer> | null {
  let body = bytes;
  for (const type of path) {
    const found = listBoxes(body).filter((box) => box.type === type);
    demand(found.length <= 1, `${type} twice`);
    if (found.length === 0) return null;
    body = found[0].body;
  }
  return body;
}

function needBox(bytes: Uint8Array<ArrayBuffer>, ...path: string[]): Uint8Array<ArrayBuffer> {
  const body = findBox(bytes, ...path);
  demand(body !== null, `${path.at(-1)} missing`);
  return body;
}

async function readPlaces(file: Blob): Promise<Place[]> {
  const places: Place[] = [];
  for (let at = 0; at + HEADER_BYTES <= file.size; ) {
    const head = new Uint8Array(await file.slice(at, at + HEADER_BYTES).arrayBuffer());
    const size = viewOf(head).getUint32(0);
    demand(size >= HEADER_BYTES && at + size <= file.size, "file length");
    places.push({ type: byteText(head.subarray(4)), start: at, body: at + HEADER_BYTES, end: at + size });
    at += size;
  }
  return places;
}

async function readTrack(file: Blob): Promise<Track> {
  const places = await readPlaces(file);
  const only = (type: string): Place => {
    const found = places.filter((place) => place.type === type);
    demand(found.length === 1, type);
    return found[0];
  };
  const [ftypAt, moovAt, mdat] = [only("ftyp"), only("moov"), only("mdat")];
  demand(moovAt.end - moovAt.start <= LONGEST_BOX_HEADER, "moov length");
  const read = async (from: number, to: number) => new Uint8Array(await file.slice(from, to).arrayBuffer());
  const [ftyp, moov] = [await read(ftypAt.start, ftypAt.end), await read(moovAt.body, moovAt.end)];
  const samples = needBox(moov, "trak", "mdia", "minf", "stbl");
  const [mvhd, tkhd, mdhd] = [needBox(moov, "mvhd"), needBox(moov, "trak", "tkhd"), needBox(moov, "trak", "mdia", "mdhd")];
  demand([mvhd, tkhd, mdhd].every(([version]) => version === 0), "long times");
  demand(![...listBoxes(moov), ...listBoxes(samples)].some(({ type }) => UNSUPPORTED.includes(type)), "table kind");
  const edits = findBox(moov, "trak", "edts", "elst");
  demand(edits === null || (edits[0] === 0 && rows(edits, 3).length === 1 && rows(edits, 3)[0][1] === 0), "edit list");
  const sizeTable = viewOf(needBox(samples, "stsz"));
  const [uniform, count] = [sizeTable.getUint32(4), sizeTable.getUint32(8)];
  demand(uniform === 0, "sample sizes");
  const sizes = Array.from({ length: count }, (_, index) => sizeTable.getUint32(12 + index * 4));
  const keys = rows(needBox(samples, "stss"), 1).map(([key]) => key);
  const offsets = rows(needBox(samples, "stco"), 1).map(([offset]) => offset - mdat.body);
  demand(count > 0 && keys[0] === 1, "first picture");
  demand(offsets.every((offset) => offset >= 0 && offset < mdat.end - mdat.body), "chunk places");
  return {
    moov,
    ftyp,
    description: needBox(samples, "stsd").join(),
    movieScale: viewOf(mvhd).getUint32(12),
    mediaScale: viewOf(mdhd).getUint32(12),
    mediaLength: viewOf(mdhd).getUint32(16),
    runs: rows(needBox(samples, "stts"), 2) as Track["runs"],
    keys,
    sizes,
    chunks: rows(needBox(samples, "stsc"), 3) as Track["chunks"],
    offsets,
    film: file.slice(mdat.body, mdat.end),
  };
}

function withNumber(body: Uint8Array, at: number, value: number): Uint8Array {
  const changed = body.slice();
  viewOf(changed).setUint32(at, value);
  return changed;
}

function rebuild(body: Uint8Array<ArrayBuffer>, changes: Readonly<Record<string, (body: Uint8Array) => Uint8Array>>): Uint8Array[] {
  return listBoxes(body).map(({ type, body: inner }) => {
    const change = changes[type];
    if (change) return makeBox(type, change(inner));
    return makeBox(type, ...(CONTAINERS.has(type) ? rebuild(inner, changes) : [inner]));
  });
}

function sumsBefore(values: readonly number[]): number[] {
  let sum = 0;
  return values.map((value) => (sum += value) - value);
}

function mergeRuns(runs: Track["runs"]): Track["runs"] {
  return runs.reduce<Track["runs"]>((merged, [count, ticks]) => {
    const last = merged.at(-1);
    if (last?.[1] === ticks) last[0] += count;
    else merged.push([count, ticks]);
    return merged;
  }, []);
}

const NO_FLAGS = 0;
const counted = (entries: readonly (readonly number[])[]): Uint8Array => table(NO_FLAGS, entries.length, ...entries.flat());

function writeMoov(tracks: readonly Track[], filmStartsAt: number): Uint8Array<ArrayBuffer> {
  const [first] = tracks;
  const samplesBefore = sumsBefore(tracks.map(({ sizes }) => sizes.length));
  const chunksBefore = sumsBefore(tracks.map(({ offsets }) => offsets.length));
  const filmBefore = sumsBefore(tracks.map(({ film }) => film.size));
  const mediaLength = tracks.reduce((sum, track) => sum + track.mediaLength, 0);
  const movieLength = Math.round((mediaLength * first.movieScale) / first.mediaScale);
  const sizes = tracks.flatMap((track) => track.sizes);
  return makeBox("moov", ...rebuild(first.moov, {
    mvhd: (body) => withNumber(body, 16, movieLength),
    tkhd: (body) => withNumber(body, 20, movieLength),
    elst: (body) => withNumber(body, 8, movieLength),
    mdhd: (body) => withNumber(body, 16, mediaLength),
    stts: () => counted(mergeRuns(tracks.flatMap(({ runs }) => runs))),
    stss: () => counted(tracks.flatMap(({ keys }, index) => keys.map((key) => [key + samplesBefore[index]]))),
    stsc: () => counted(tracks.flatMap(({ chunks }, index) => chunks.map(([chunk, ...rest]) => [chunk + chunksBefore[index], ...rest]))),
    stsz: () => table(NO_FLAGS, 0, sizes.length, ...sizes),
    stco: () => counted(tracks.flatMap(({ offsets }, index) => offsets.map((offset) => [offset + filmBefore[index] + filmStartsAt]))),
  }));
}

export async function joinClips(files: readonly Blob[]): Promise<JoinedClip | null> {
  try {
    const tracks = await Promise.all(files.map(readTrack));
    demand(tracks.length > 0, "no files");
    const [first] = tracks;
    const alike = tracks.every(({ description, movieScale, mediaScale }) => description === first.description && movieScale === first.movieScale && mediaScale === first.mediaScale);
    demand(alike, "different pictures");
    const moovBytes = writeMoov(tracks, 0).length;
    const moov = writeMoov(tracks, first.ftyp.length + moovBytes + HEADER_BYTES);
    const filmBytes = tracks.reduce((sum, { film }) => sum + film.size, 0);
    const filmHead = makeBox("mdat");
    viewOf(filmHead).setUint32(0, HEADER_BYTES + filmBytes);
    const startsAt = sumsBefore(tracks.map(({ mediaLength }) => mediaLength));
    return {
      file: new Blob([first.ftyp, moov, filmHead, ...tracks.map(({ film }) => film)], { type: "video/mp4" }),
      spans: tracks.map(({ mediaLength, mediaScale }, index) => ({ from: startsAt[index] / mediaScale, to: (startsAt[index] + mediaLength) / mediaScale })),
    };
  } catch (error) {
    if (error instanceof Unjoinable || error instanceof RangeError) return null;
    throw error;
  }
}
