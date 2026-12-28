// @ts-nocheck
import sceneList from "./scenes.json";

export type SceneName = keyof typeof sceneList.scenes;
export type SceneFiles = Readonly<Record<string, string>>;

export interface Focus {
  x: number;
  y: number;
}

interface Framing {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface ScenePicture {
  kind: "figure" | "scene";
  src: string;
  video: string | null;
  focus: Focus;
  framing?: Framing;
}

interface ListedPicture {
  kind: string;
  file: string;
  video?: string;
  focus: Focus;
  framing?: Framing;
}

export interface SceneList {
  pictures: Readonly<Record<string, ListedPicture>>;
  scenes: Readonly<Record<SceneName, string>>;
}

export function pictureOfScene(scene: SceneName, files: SceneFiles | null, list: SceneList = sceneList): ScenePicture | null {
  const listed = list.pictures[list.scenes[scene]];
  const src = listed && files?.[listed.file];
  if (!src) return null;
  const isScene = listed.kind === "scene";
  return {
    kind: isScene ? "scene" : "figure",
    src,
    video: (isScene && listed.video && files[listed.video]) || null,
    focus: listed.focus,
    ...(isScene && listed.framing ? { framing: listed.framing } : {}),
  };
}

interface Size {
  width: number;
  height: number;
}

function placeFocus(focus: number, shown: number, picture: number): number {
  const hidden = picture - shown;
  return hidden <= 0 ? 50 : (Math.min(hidden, Math.max(0, focus * picture - shown / 2)) / hidden) * 100;
}

export function focusPosition(focus: Focus, box: Size, picture: Size): { x: number; y: number } {
  const scale = Math.max(box.width / picture.width, box.height / picture.height);
  return {
    x: placeFocus(focus.x, box.width, picture.width * scale),
    y: placeFocus(focus.y, box.height, picture.height * scale),
  };
}

export function framedImage(framing: Framing, box: Size, picture: Size) {
  const { left, top, right, bottom } = framing;
  const cover = Math.max(box.width / picture.width, box.height / picture.height);
  const fit = Math.min(box.width / (picture.width * (right - left)), box.height / (picture.height * (bottom - top)));
  const scale = Math.max(cover, fit);
  const width = picture.width * scale;
  const height = picture.height * scale;
  const x = placeFocus((left + right) / 2, box.width, width) * (box.width - width) / 100;
  const y = placeFocus((top + bottom) / 2, box.height, height) * (box.height - height) / 100;
  return { width, height, x, y };
}
