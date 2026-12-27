// @ts-nocheck
import { createElement } from "../../desktop/dom";
import type { MemoriesPanel, MemorySlot, MomentPanel, SessionView } from "../contract";
import { text } from "../parts/pieces";
import { createKeyedHost } from "../reading/dom-sync";
import { createFaceChip, type FaceSubject } from "../reading/face-chip";
import type { ShellFactory, ShellScene, ShellTools } from "./types";
import "./photo-strip.css";

interface Album {
  heading: string;
  person: { name: string; portraits: string } | null;
  places: readonly { words: RegExp; background: string }[];
}

const PLAIN_ALBUM: Album = { heading: "기억", person: null, places: [] };

const ALBUMS: Readonly<Record<string, Album>> = {
  "cf-pw5-hina-chan-v1": {
    heading: "13년",
    person: { name: "나나", portraits: "campus-nana" },
    places: [
      { words: /그네|놀이터/, background: "swing-playground" },
      { words: /부엌|주방|팬케이크/, background: "nana-kitchen" },
      { words: /거실|소파/, background: "family-living-room" },
      { words: /해변|바다|바닷가/, background: "summer-beach" },
      { words: /도서관|열람실/, background: "campus-library" },
      { words: /연구실/, background: "professor-office" },
      { words: /캠퍼스/, background: "campus-grounds" },
    ],
  },
};

const NOW_KEY = "now";
const UNTOLD = "아직 꺼내지 않은 이야기";
const AGE = /^\d{1,3}$/;
const HANGUL = /[가-힣]/;

function albumOf(session: SessionView): Album {
  return Object.hasOwn(ALBUMS, session.world.id) ? ALBUMS[session.world.id]! : PLAIN_ALBUM;
}

function faceOf(session: SessionView, { person }: Album): FaceSubject {
  const segments = session.turns.flatMap((turn) => turn.segments);
  const latest = segments.reverse().find((segment) =>
    person ? segment.portrait?.startsWith(`${person.portraits}-`) : segment.kind === "speech" && segment.speaker !== null);
  return {
    name: person?.name ?? latest?.speaker ?? session.world.name,
    portraits: [latest?.portrait, ...(latest?.portraitFallbacks ?? []), ...(person ? [`${person.portraits}-normal`] : [])],
  };
}

function countWords({ slots, remembered }: MemoriesPanel): string {
  return `${slots.length}칸 중 ${remembered}칸 기억됨`;
}

function photo(slot: MemorySlot, picture: string | null): HTMLElement {
  const frame = createElement("span", { className: "ps-photo" });
  frame.setAttribute("aria-hidden", "true");
  if (picture) {
    const image = createElement("img", { className: "ps-picture", alt: "", decoding: "async" });
    image.addEventListener("error", () => image.remove());
    image.src = picture;
    frame.append(image);
  }
  if (AGE.test(slot.key)) frame.append(text("ps-age", slot.key, "b"));
  return frame;
}

function createNote() {
  const element = createElement("div", { className: "ps-note" });
  const show = createKeyedHost(element);
  return {
    element,
    update(moment: MomentPanel, name: string | null) {
      const mood = moment.mood && HANGUL.test(moment.mood) ? moment.mood : null;
      show([moment, name], () => [
        text("ps-note-title", name ? `${name}, 바로 지금` : "바로 지금", "b"),
        text("ps-note-act", moment.text ?? "아직 알 수 없어요.", "p"),
        ...(moment.place ? [text("ps-note-place", moment.place, "p")] : []),
        ...(mood ? [text("ps-note-mood", `기분 ${mood}`, "p")] : []),
      ]);
    },
  };
}

function createFrames({ art, openSheet }: ShellTools) {
  const element = createElement("section", { className: "ps-memories", ariaLabel: "기억 사진" });
  const toggle = createElement("button", { type: "button", className: "ps-heading" });
  const heading = createElement("b");
  const count = createElement("span", { className: "ps-count" });
  toggle.append(heading, count);
  const list = createElement("ul", { className: "ps-frames" });
  const showFrames = createKeyedHost(list);
  element.append(toggle, list);

  function setOpen(open: boolean): void {
    list.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
  }
  setOpen(true);
  toggle.addEventListener("click", () => setOpen(Boolean(list.hidden)));

  function enlarge(slot: MemorySlot, words: string, picture: string | null): void {
    const body = createElement("div", { className: "ps-large" });
    body.append(photo(slot, picture), text("ps-large-text", words, "p"));
    openSheet({ title: slot.label, body });
  }

  function frame(slot: MemorySlot, picture: string | null): HTMLElement {
    const item = createElement("li", { className: "ps-frame" });
    item.dataset.told = String(slot.text !== null);
    const words = createElement("span", { className: "ps-words" });
    words.append(text("ps-label", slot.label), text("ps-text", slot.text ?? UNTOLD));
    const told = slot.text;
    const card = told === null
      ? createElement("div", { className: "ps-card" })
      : createElement("button", { type: "button", className: "ps-card", title: "크게 보기" });
    card.append(photo(slot, picture), words);
    if (told !== null) card.addEventListener("click", () => enlarge(slot, told, picture));
    item.append(card);
    return item;
  }

  return {
    element,
    update(memories: MemoriesPanel, album: Album, session: SessionView) {
      const pictureOf = ({ key, text: told }: MemorySlot): string | null => {
        if (told === null) return null;
        const place = album.places.find(({ words }) => words.test(told));
        return art.background(place?.background ?? (key === NOW_KEY ? session.location?.background : null));
      };
      const frames = memories.slots.map((slot) => ({ slot, picture: pictureOf(slot) }));
      heading.textContent = album.heading;
      count.textContent = countWords(memories);
      showFrames(frames, () => frames.map(({ slot, picture }) => frame(slot, picture)));
    },
  };
}

function createMasthead({ openDrawer }: ShellTools) {
  const element = createElement("header", { className: "ps-masthead" });
  const plate = createElement("div", { className: "ps-plate" });
  const title = text("ps-title", "", "b");
  const place = text("ps-place", "", "p");
  plate.append(title, place);
  const corner = createElement("button", { type: "button", className: "ps-corner" });
  const face = createElement("span", { className: "ps-corner-face" });
  const count = createElement("span", { className: "ps-corner-count" });
  corner.append(face, count);
  corner.addEventListener("click", () => openDrawer());
  element.append(plate, corner);
  const showFace = createKeyedHost(face);
  return {
    element,
    showFace,
    update({ session, panels: { memories, moment } }: ShellScene) {
      title.textContent = session.world.name;
      place.textContent = moment?.place ?? session.location?.name ?? "";
      place.hidden = place.textContent === "";
      corner.hidden = !memories && !moment;
      count.textContent = memories ? `${memories.remembered} / ${memories.slots.length}` : "지금";
      corner.setAttribute("aria-label", memories ? `앨범 열기, ${countWords(memories)}` : "앨범 열기");
    },
  };
}

export const createPhotoStripShell: ShellFactory = (tools) => {
  const masthead = createMasthead(tools);
  const pile = createElement("div", { className: "ps-pile" });
  const paper = createElement("div", { className: "ps-paper" });
  const now = createElement("div", { className: "ps-now" });
  const shot = createElement("div", { className: "ps-shot" });
  const showShot = createKeyedHost(shot);
  const note = createNote();
  const frames = createFrames(tools);
  now.append(shot, note.element);
  paper.append(now, frames.element);
  pile.append(paper);

  return {
    drawer: { title: "앨범", openLabel: "앨범 열기" },
    masthead: masthead.element,
    update(scene) {
      const { session, panels: { memories, moment } } = scene;
      const album = albumOf(session);
      const face = faceOf(session, album);
      const drawFace = () => [createFaceChip(tools.art, face, "rd-face-large")];
      masthead.update(scene);
      masthead.showFace(face, drawFace);
      showShot(face, drawFace);
      now.hidden = !moment;
      if (moment) note.update(moment, album.person?.name ?? null);
      frames.element.hidden = !memories;
      if (memories) frames.update(memories, album, session);
      return memories || moment ? [{ id: "album", label: "앨범", body: pile }] : [];
    },
  };
};
