// @ts-nocheck
export { parseManifest } from "./clip-manifest.mjs";

export interface PictureRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface HitArea extends PictureRect {
  id: string;
}

export interface Scenery {
  id: string;
  label: string;
  opens: string;
  areas: PictureRect[];
}

export interface LineCue {
  part: "enter" | "main" | "exit";
  at: number;
  voice: string;
}

export interface ClipLine {
  id: string;
  cues: LineCue[];
}

export interface Clip {
  file: string;
  loop: boolean;
  variants: string[];
  enter?: string;
  exit?: string;
  from?: string;
  rest?: boolean;
  lines?: ClipLine[];
}

export interface PhoneFiles {
  area: PictureRect;
  files: ReadonlyMap<string, string>;
}

export interface ClipManifest {
  width: number;
  height: number;
  fps: number;
  poster: string;
  hitAreas: HitArea[];
  figure?: PictureRect;
  scenery?: Scenery[];
  phone?: PhoneFiles;
  clips: Map<string, Clip>;
}
