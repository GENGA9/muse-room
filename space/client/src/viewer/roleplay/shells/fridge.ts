// @ts-nocheck
import { createElement } from "../../desktop/dom";
import type { RoleplayArt } from "../art";
import type { DutyItem, FactItem, PastDay, SessionPanels, SessionView, TodayPanel, VowPanel } from "../contract";
import { dayLabel, emptyLine, text } from "../parts/pieces";
import { createKeyedHost } from "../reading/dom-sync";
import { createFaceChip } from "../reading/face-chip";
import { faceFocusOf } from "../reading/face-focus";
import type { ShellFactory, ShellScene } from "./types";
import "./fridge.css";

const NOTES = [
  { id: "today", label: "오늘" },
  { id: "vow", label: "그녀의 한마디" },
  { id: "past", label: "이전" },
] as const;

type NoteId = (typeof NOTES)[number]["id"];

const FLAWLESS_SCORE = 100;
const PASSING_SCORE = 90;
const PLACE_FACT = "scene_tag";

interface Sitter {
  name: string | null;
  portraits: readonly string[];
}

function latestSitter({ turns, world }: SessionView, art: RoleplayArt): Sitter {
  for (const turn of [...turns].reverse()) {
    for (const segment of [...turn.segments].reverse()) {
      const portraits = [segment.portrait, ...(segment.portraitFallbacks ?? [])].filter((id): id is string => art.portrait(id) !== null);
      if (portraits.length > 0) return { name: segment.speaker, portraits };
    }
  }
  const cover = world.coverArt?.portrait;
  return { name: null, portraits: cover && art.portrait(cover) ? [cover] : [] };
}

function captionFacts({ session, panels }: ShellScene): FactItem[] {
  const written = (panels.facts ?? []).filter((item) => item.text.trim());
  const place = session.location?.name;
  if (!place || written.some((item) => item.id === PLACE_FACT)) return written;
  return [...written, { id: PLACE_FACT, label: "장소", text: place, value: null }];
}

function factWords(items: readonly FactItem[]): HTMLElement {
  const list = createElement("dl", { className: "fg-facts" });
  for (const item of items) {
    const pair = createElement("div");
    pair.append(createElement("dt", { className: "rd-unseen", textContent: item.label }), createElement("dd", { textContent: item.text }));
    list.append(pair);
  }
  return list;
}

function stamp(score: number | null, waiting = "아직"): HTMLElement {
  const mark = text("fg-stamp", score === null ? waiting : `${score}%`, "b");
  mark.dataset.grade = score === null ? "waiting" : score >= FLAWLESS_SCORE ? "flawless" : score < PASSING_SCORE ? "poor" : "good";
  return mark;
}

function dutyRow({ text: task, note }: Pick<DutyItem, "text" | "note">, state: "done" | "open" | "hers", mark: HTMLElement): HTMLElement {
  const item = createElement("li", { className: "fg-duty" });
  item.dataset.state = state;
  const box = createElement("i", { className: "fg-check" });
  box.setAttribute("aria-hidden", "true");
  const words = createElement("div", { className: "fg-words" });
  words.append(text("fg-task", task), ...(note ? [text("fg-remark", note, "small")] : []));
  item.append(box, words, mark);
  return item;
}

function progressWords({ day, items, done }: TodayPanel): string {
  return [...(day === null ? [] : [dayLabel(day)]), `${items.length}개 중 ${done}개 끝`].join(" · ");
}

function todayNote(today: TodayPanel | undefined, vow: VowPanel | undefined): HTMLElement[] {
  const items = today?.items ?? [];
  const ownDuty = vow && !items.some((item) => item.text === vow.text) ? vow : null;
  const summary = createElement("div", { className: "fg-summary" });
  if (today) {
    const average = text("fg-average", today.average === null ? "채점 전" : `${today.average}%`, "b");
    average.dataset.scored = String(today.average !== null);
    summary.append(text("fg-progress", progressWords(today)), average);
  }
  const list = createElement("ul", { className: "fg-list" });
  list.append(
    ...items.map((item) => dutyRow(item, item.score === null ? "open" : "done", stamp(item.score))),
    ...(ownDuty ? [dutyRow({ text: ownDuty.text, note: "목록에 없던 일. 그녀가 직접 적었다." }, "hers", stamp(null, "늘"))] : []),
  );
  return [
    ...(today ? [summary] : []),
    ...(items.length === 0 ? [emptyLine("오늘 할 일이 아직 적혀 있지 않아요.")] : []),
    ...(items.length > 0 || ownDuty ? [list] : []),
  ];
}

function vowNote(vow: VowPanel | undefined): HTMLElement[] {
  if (!vow) return [emptyLine("아직 적어 둔 한마디가 없어요.")];
  const card = createElement("div", { className: "fg-vow" });
  const tally = createElement("div", { className: "fg-tally" });
  const strokes = createElement("span", { className: "fg-strokes" });
  strokes.setAttribute("aria-hidden", "true");
  strokes.append(...Array.from({ length: vow.marks }, () => createElement("i")));
  tally.append(...(vow.marks > 0 ? [strokes] : []), text("fg-count", `다시 적은 횟수 ${vow.count}번`));
  card.append(text("fg-remark", "당신이 아니라 그녀가 추가함", "small"), text("fg-vow-text", vow.text, "p"), tally);
  return [card];
}

function pastNote(days: readonly PastDay[]): HTMLElement[] {
  if (days.length === 0) return [emptyLine("아직 지난 날이 없어요.")];
  const list = createElement("ul", { className: "fg-list" });
  list.append(...days.map((item) => {
    const line = createElement("li", { className: "fg-past" });
    line.append(text("fg-day", dayLabel(item.day), "b"), stamp(item.score, "채점 전"), text("fg-task", item.remark ?? "적어 둔 말이 없어요."));
    return line;
  }));
  return [list];
}

const NOTE_WRITERS: Readonly<Record<NoteId, { read(panels: SessionPanels): unknown; write(panels: SessionPanels): HTMLElement[] }>> = {
  today: { read: ({ today, vow }) => [today, vow], write: ({ today, vow }) => todayNote(today, vow) },
  vow: { read: ({ vow }) => [vow], write: ({ vow }) => vowNote(vow) },
  past: { read: ({ pastDays }) => [pastDays], write: ({ pastDays }) => pastNote(pastDays ?? []) },
};

function createPhoto(art: RoleplayArt) {
  const element = createElement("figure", { className: "fg-photo" });
  const frame = createElement("div", { className: "fg-frame" });
  const place = createElement("img", { className: "fg-place", alt: "", hidden: true });
  const person = createElement("img", { className: "fg-person", alt: "", hidden: true });
  const caption = createElement("figcaption", { className: "fg-caption" });
  const showCaption = createKeyedHost(caption);
  let candidates: readonly string[] = [];
  let candidate = 0;
  frame.append(place, person);
  element.append(frame, caption);

  function hang(image: HTMLImageElement, url: string | null): void {
    image.hidden = url === null;
    if (url !== null && image.dataset.url !== url) {
      image.dataset.url = url;
      image.src = url;
    }
  }

  function pose(): void {
    const id = candidates[candidate] ?? null;
    hang(person, art.portrait(id));
    if (id === null) return;
    const { faceX, faceY } = faceFocusOf(id);
    person.style.transform = `translate(${-faceX}%, ${-faceY}%)`;
  }

  person.addEventListener("error", () => {
    candidate += 1;
    pose();
  });

  return {
    element,
    update(scene: ShellScene, { name, portraits }: Sitter) {
      hang(place, art.background(scene.session.location?.background));
      if (JSON.stringify(portraits) !== JSON.stringify(candidates)) {
        candidates = portraits;
        candidate = 0;
        pose();
      }
      person.alt = name ?? "";
      const facts = captionFacts(scene);
      element.dataset.empty = String(portraits.length === 0 && Boolean(place.hidden));
      showCaption([name, facts], () => [...(name ? [text("fg-name", name, "b")] : []), ...(facts.length > 0 ? [factWords(facts)] : [])]);
    },
  };
}

function createMagnets(onPick: (id: NoteId) => void) {
  const element = createElement("div", { className: "fg-magnets" });
  element.setAttribute("role", "group");
  element.setAttribute("aria-label", "쪽지 고르기");
  const buttons = NOTES.map(({ id, label }) => {
    const button = createElement("button", { type: "button", className: "fg-magnet", textContent: label });
    button.dataset.note = id;
    button.addEventListener("click", () => onPick(id));
    return button;
  });
  element.append(...buttons);
  return {
    element,
    mark(picked: NoteId) {
      for (const button of buttons) button.setAttribute("aria-pressed", String(button.dataset.note === picked));
    },
  };
}

function createNote({ id, label }: (typeof NOTES)[number]) {
  const element = createElement("section", { className: "fg-note", ariaLabel: label });
  element.dataset.note = id;
  const page = createElement("div", { className: "fg-page" });
  element.append(createElement("h3", { className: "fg-title", textContent: label }), page);
  const show = createKeyedHost(page);
  const { read, write } = NOTE_WRITERS[id];
  return { id, element, update: (panels: SessionPanels) => show(read(panels), () => write(panels)) };
}

function createFaceLine(art: RoleplayArt) {
  const element = createElement("div", { className: "fg-face-line" });
  const show = createKeyedHost(element);
  return {
    element,
    update(scene: ShellScene, { name, portraits }: Sitter) {
      const { today } = scene.panels;
      const facts = captionFacts(scene);
      const feelings = facts.filter((item) => item.id !== PLACE_FACT).map((item) => item.text);
      const place = facts.find((item) => item.id === PLACE_FACT)?.text;
      const heading = [...(name ? [name] : []), ...feelings].join(" · ") || scene.session.world.name;
      const progress = [
        ...(today && today.day !== null ? [dayLabel(today.day)] : []),
        ...(today ? [`${today.done}/${today.items.length} 완료`] : []),
        ...(place ? [place] : []),
      ].join(" · ");
      show([name, portraits, heading, progress], () => {
        const words = createElement("div", { className: "fg-face-words" });
        words.append(text("fg-face-name", heading, "b"), text("fg-face-progress", progress));
        return [createFaceChip(art, { name: name ?? scene.session.world.name, portraits }), words];
      });
    },
  };
}

export const createFridgeShell: ShellFactory = ({ art, openDrawer }) => {
  const photo = createPhoto(art);
  const notes = NOTES.map(createNote);
  const board = createElement("div", { className: "fg-board" });
  board.append(photo.element, ...notes.map((note) => note.element));

  const doorMagnets = createMagnets(pick);
  const pocketMagnets = createMagnets((id) => {
    pick(id);
    openDrawer();
  });
  const faceLine = createFaceLine(art);
  const strip = createElement("div", { className: "fg-pocket" });
  strip.append(faceLine.element, pocketMagnets.element);
  const footer = createElement("p", { className: "fg-label", textContent: "봉사 기록 · 그녀가 기록함" });

  function pick(id: NoteId): void {
    for (const note of notes) note.element.hidden = note.id !== id;
    doorMagnets.mark(id);
    pocketMagnets.mark(id);
  }

  pick("today");

  return {
    drawer: { title: "냉장고 쪽지", openLabel: "냉장고 쪽지 열기" },
    strip,
    masthead: doorMagnets.element,
    footer,
    update(scene) {
      const sitter = latestSitter(scene.session, art);
      photo.update(scene, sitter);
      faceLine.update(scene, sitter);
      for (const note of notes) note.update(scene.panels);
      return [{ id: "notes", label: "냉장고 쪽지", body: board }];
    },
  };
};
