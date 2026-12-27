// @ts-nocheck
import { createElement } from "../../desktop/dom";
import type { FactItem, KillBroadcast, MapMarker, MapPanel, RosterMember, RosterPanel, SessionPanels, Turn } from "../contract";
import { createPartStack, killNote } from "../parts";
import { actionButton, createEditor, type Editor } from "../parts/editor";
import { createMarkerBoard } from "../parts/marker-board";
import { dayLabel, emptyLine, factList, gauge, row, type RowContent, rowList, text } from "../parts/pieces";
import { createKeyedHost } from "../reading/dom-sync";
import { createFaceChip } from "../reading/face-chip";
import { createLineIcon } from "../reading/line-icons";
import { drawIslandMap, placeMarkers, sortPlaces } from "./island-map";
import type { ShellFactory, ShellScene, ShellTools } from "./types";
import "./terminal.css";

const LINE_FACTS: ReadonlySet<string> = new Set(["day-count", "time-period", "location", "survivors"]);
const SCORE_FACT = "user-kp";
const DANGEROUS_SCORE = 3;
const MARKER_NAME = { note: "메모", supply: "물자", danger: "위험" } as const;
const TONES: Readonly<Record<string, string>> = { 아침: "morning", 오후: "afternoon", 밤: "night" };

type RosterFilter = "all" | "alive" | "dead";

const FILTERS: readonly { id: RosterFilter; label: string }[] = [
  { id: "all", label: "전체" },
  { id: "alive", label: "생존" },
  { id: "dead", label: "사망" },
];

function factText(panels: SessionPanels, id: string): string | null {
  return panels.facts?.find((item) => item.id === id)?.text ?? null;
}

interface Bearings {
  day: string | null;
  time: string | null;
  survivors: string | null;
  total: number | null;
  place: string | null;
}

function bearingsOf({ session, panels }: ShellScene): Bearings {
  const day = panels.facts?.find((item) => item.id === "day-count");
  return {
    day: day ? dayLabel(day.value) : null,
    time: factText(panels, "time-period"),
    survivors: panels.roster ? String(panels.roster.survivors) : factText(panels, "survivors"),
    total: panels.roster?.total ?? null,
    place: panels.map?.current?.name ?? session.location?.name ?? factText(panels, "location"),
  };
}

function placeTag(name: string): HTMLElement {
  const tag = createElement("span", { className: "tm-place" });
  tag.append(createLineIcon("pin"), text("tm-place-name", name));
  return tag;
}

function markerWords(map: MapPanel, marker: MapMarker, index: number): RowContent {
  const [{ number, spotId }] = placeMarkers([marker]) as [ReturnType<typeof placeMarkers>[number]];
  const placeName = map.places.find((place) => place.id === marker.placeId)?.name ?? null;
  const heading = marker.label ?? marker.note ?? "이름 없는 표시";
  const where = spotId ? placeName : placeName ? `${placeName} (지도에 그리지 않은 곳)` : "지도에서 자리를 알 수 없음";
  return {
    main: `${number + index}. ${heading}`,
    note: [marker.label ? marker.note : null, where === heading ? null : where].filter(Boolean).join(" · ") || null,
    side: marker.mine ? "내 표시" : MARKER_NAME[marker.kind],
  };
}

function placeNotes(map: MapPanel): HTMLElement[] {
  const { inside, offMap } = sortPlaces(map);
  const buildings = [...new Set(inside.map((place) => place.within))];
  return [
    ...(inside.length > 0 ? [
      createElement("h4", { className: "pt-title", textContent: "건물 안" }),
      ...buildings.map((building) => text("tm-map-places", `${building}: ${inside.filter((place) => place.within === building).map((place) => place.name).join(", ")}`, "p")),
    ] : []),
    ...(offMap.length > 0 ? [
      createElement("h4", { className: "pt-title", textContent: "지도에 자리를 그리지 않은 곳" }),
      text("tm-map-places", offMap.join(", "), "p"),
    ] : []),
  ];
}

function createBigMap({ art, player }: ShellTools) {
  const element = createElement("div", { className: "tm-big-map" });
  const mapHost = createElement("div", { className: "tm-map-host" });
  const details = createElement("div", { className: "tm-map-details" });
  const hereHost = createElement("div");
  const notesHost = createElement("div");
  let shown: MapPanel | null = null;
  const board = createMarkerBoard({ player, describe: (marker, index) => (shown ? markerWords(shown, marker, index) : { main: "" }) });
  details.append(hereHost, createElement("h4", { className: "pt-title", textContent: "지도 표시" }), board.element, notesHost);
  element.append(mapHost, details);
  const showMap = createKeyedHost(mapHost);
  const showHere = createKeyedHost(hereHost);
  const showNotes = createKeyedHost(notesHost);
  return {
    element,
    update({ session, panels, busy = false }: ShellScene) {
      const { map } = panels;
      if (!map) return;
      shown = map;
      board.update(map, busy);
      const canPick = board.canAdd() && !busy;
      showMap([map, canPick], () => [drawIslandMap(map, true, canPick ? board.addAt : undefined)]);
      const picture = art.background(session.location?.background);
      showHere([map.current, picture], () => {
        const here = createElement("p", { className: "tm-map-here" });
        here.append(createElement("b", { textContent: map.current?.name ?? "알 수 없는 곳" }), text("tm-map-now", "지금 여기"));
        return picture
          ? [here, createElement("img", { className: "tm-map-picture", src: picture, alt: `${map.current?.name ?? "지금 있는 곳"} 풍경` })]
          : [here];
      });
      showNotes(map.places, () => placeNotes(map));
    },
  };
}

function broadcastCard(broadcast: KillBroadcast, total: number | null): HTMLElement {
  const { victim, killer, cause, gained, score, survivors, survivorsBefore } = broadcast;
  const card = createElement("section", { className: "tm-broadcast", ariaLabel: `킬 방송: ${victim.name}` });
  const head = createElement("header", { className: "tm-broadcast-head" });
  head.append(text("tm-broadcast-mark", "킬"), text("tm-broadcast-left", total === null ? `${survivors}명` : `${survivors}/${total}`, "b"));
  const body = createElement("div", { className: "tm-broadcast-body" });
  const rows: [string, string][] = [
    ["피해자", victim.name],
    ["살해자", killer?.name ?? "알 수 없음"],
    ["사인", cause ?? "알려지지 않음"],
  ];
  if (killer && gained) rows.push(["KP 변동", `${killer.name} +${gained}KP${score === null ? "" : ` (누적 ${score}KP)`}`]);
  rows.push(["생존자", survivorsBefore === undefined ? `${survivors}명` : `${survivorsBefore} → ${survivors}`]);
  const list = createElement("dl");
  for (const [term, words] of rows) list.append(createElement("dt", { textContent: term }), createElement("dd", { textContent: words }));
  body.append(createElement("h3", { textContent: "[ 킬 방송 ]" }), list);
  card.append(head, body);
  return card;
}

function createStatusTab({ art, openSheet, player }: ShellTools) {
  const element = createElement("div", { className: "tm-status" });
  const me = createElement("div", { className: "tm-me" });
  const name = createElement("b");
  const fileButton = createElement("button", { type: "button", className: "tm-small-button", textContent: "학생 파일" });
  me.append(name, fileButton);
  const gauges = createElement("div", { className: "tm-gauges" });
  const facts = createElement("div");
  const scoreOnWeapon = ({ bag, facts: items }: SessionPanels) => {
    const score = items?.find((item) => item.id === SCORE_FACT)?.value ?? null;
    return player && bag?.weapon && bag.actions && score !== null ? `KP ${score}` : null;
  };
  const stack = createPartStack(["conditions", "bag", "allies", "intel"], art, player, { weaponSide: scoreOnWeapon });
  element.append(me, gauges, facts, stack.element);
  const showGauges = createKeyedHost(gauges);
  const showFacts = createKeyedHost(facts);
  let profile: readonly FactItem[] = [];
  fileButton.addEventListener("click", () => {
    const body = createElement("div", { className: "tm-file" });
    body.append(factList(profile));
    openSheet({ title: "학생 파일", body });
  });
  return {
    element,
    update({ session, panels, busy }: ShellScene) {
      name.textContent = session.playerName;
      profile = (panels.profile ?? []).filter((item) => item.text.trim());
      fileButton.hidden = profile.length === 0;
      showGauges(panels.gauges ?? [], () => (panels.gauges ?? []).map(gauge));
      const others = (panels.facts ?? []).filter((item) => !LINE_FACTS.has(item.id) && !(item.id === SCORE_FACT && scoreOnWeapon(panels) !== null));
      showFacts(others, () => (others.length > 0 ? [factList(others)] : []));
      stack.update(panels, busy);
    },
  };
}

function createRosterTab({ art, player }: ShellTools) {
  const element = createElement("div", { className: "tm-roster" });
  const filterRow = createElement("div", { className: "tm-filter" });
  const count = createElement("span", { className: "tm-count" });
  const unnamed = createElement("p", { className: "tm-unnamed", hidden: true });
  const list = createElement("ul", { className: "tm-students" });
  const showList = createKeyedHost(list);
  let filter: RosterFilter = "all";
  let openId: string | null = null;
  let roster: RosterPanel | null = null;
  let isBusy = false;
  let storyId: string | null = null;
  let editing: { id: string; editor: Editor } | null = null;
  const edit = player?.edit;

  function closeEditor(): void {
    const id = editing?.id;
    editing = null;
    draw();
    if (id) focusStudent(id);
  }

  function openEditor(member: RosterMember, maxLength: number): void {
    if (!edit) return;
    const editor = createEditor({
      label: `${member.name} 메모 고치기`,
      fields: [{ id: "text", label: "메모", value: member.note ?? "", maxLength, multiline: true, placeholder: "나만 보는 메모예요" }],
      save: ({ text: words = "" }) => edit({ kind: "note", characterId: member.id, text: words }),
      onSaved: closeEditor,
      onCancel: closeEditor,
    });
    editing = { id: member.id, editor };
    draw();
    editor.focus();
  }

  const filterButtons = FILTERS.map(({ id, label }) => {
    const button = createElement("button", { type: "button", textContent: label });
    button.addEventListener("click", () => {
      filter = id;
      draw();
    });
    return { id, button };
  });
  filterRow.setAttribute("role", "group");
  filterRow.setAttribute("aria-label", "명단 거르기");
  filterRow.append(...filterButtons.map(({ button }) => button), count);
  element.append(filterRow, unnamed, list);

  function studentCard(member: RosterMember, unsure: boolean): HTMLElement {
    const card = createElement("div", { className: "tm-student-card" });
    const words = createElement("div");
    words.append(text("tm-student-state", member.alive ? (unsure ? "사망이 확인되지 않음" : "생존") : "사망", "small"));
    const noteMax = edit ? roster?.noteMax : undefined;
    if (editing?.id === member.id) {
      editing.editor.setBusy(isBusy);
      words.append(editing.editor.element);
    } else {
      const note = text("tm-student-note", member.note ?? "적어 둔 메모가 없어요.", "p");
      note.dataset.written = String(member.note !== null);
      words.append(note);
      if (noteMax !== undefined) {
        const label = member.note === null ? "메모 적기" : "메모 고치기";
        words.append(actionButton(label, () => openEditor(member, noteMax), { name: `${member.name} ${label}`, disabled: isBusy }));
      }
    }
    card.append(createFaceChip(art, { name: member.name, portraits: [member.portrait] }, "rd-face-large"), words);
    return card;
  }

  function studentRow(member: RosterMember, { hasScores, unnamedDeaths }: RosterPanel): HTMLElement {
    const item = createElement("li", { className: "tm-student" });
    item.dataset.alive = String(member.alive);
    const open = openId === member.id;
    const button = createElement("button", { type: "button", className: "tm-student-name" });
    button.setAttribute("aria-expanded", String(open));
    button.append(createElement("i"), text("tm-student-label", member.name), ...(member.alive ? [] : [text("rd-unseen", "사망")]));
    if (hasScores && member.score !== null) {
      const score = text("tm-score", `${member.score} KP`, "b");
      score.dataset.danger = String(member.score >= DANGEROUS_SCORE);
      button.append(score);
    }
    button.addEventListener("click", () => {
      openId = open ? null : member.id;
      editing = null;
      draw();
      focusStudent(member.id);
    });
    item.append(button, ...(open ? [studentCard(member, unnamedDeaths > 0)] : []));
    return item;
  }

  function focusStudent(id: string): void {
    const index = shownMembers().findIndex((member) => member.id === id);
    const button = list.children[index]?.children[0];
    (button as HTMLElement | undefined)?.focus({ preventScroll: true });
  }

  function shownMembers(): RosterMember[] {
    return roster?.members.filter((member) => filter === "all" || member.alive === (filter === "alive")) ?? [];
  }

  function draw(): void {
    if (!roster) return;
    const current = roster;
    for (const { id, button } of filterButtons) button.setAttribute("aria-pressed", String(id === filter));
    count.textContent = `${current.survivors}/${current.total}`;
    unnamed.hidden = current.unnamedDeaths === 0;
    unnamed.textContent = current.unnamedDeaths === 0 ? "" : `이름이 확인되지 않은 사망 ${current.unnamedDeaths}명`;
    const members = shownMembers();
    showList([filter, openId, current, isBusy, editing?.id], () =>
      members.length > 0 ? members.map((member) => studentRow(member, current)) : [createElement("li", { className: "pt-empty", textContent: "해당하는 학생이 없어요." })]);
  }

  return {
    element,
    update(next: RosterPanel, { session, busy = false }: ShellScene) {
      if (storyId !== session.id) editing = null;
      storyId = session.id;
      roster = next;
      isBusy = busy;
      const writing = editing?.editor.element.contains(document.activeElement) ?? false;
      draw();
      if (writing && !editing?.editor.element.contains(document.activeElement)) editing?.editor.focus();
    },
  };
}

function createKillsTab() {
  const element = createElement("div", { className: "tm-kills" });
  const show = createKeyedHost(element);

  function build({ kills = [], roster }: SessionPanels): HTMLElement[] {
    const days = [...new Set(kills.map((kill) => kill.day))].sort((a, b) => (b ?? -1) - (a ?? -1));
    const sections = days.map((day) => daySection(dayLabel(day), kills.filter((kill) => kill.day === day).reverse().map((kill) =>
      row({ main: kill.victim.name, note: killNote(kill) }))));
    const recorded = new Set(kills.map((kill) => kill.victim.name));
    const nameOnly = roster?.members.filter((member) => !member.alive && !recorded.has(member.name)) ?? [];
    if (nameOnly.length > 0) sections.push(daySection("이름만 확인됨", nameOnly.map((member) => row({ main: member.name, note: "방송 기록 없음" }))));
    if (roster && roster.unnamedDeaths > 0) sections.push(emptyLine(`이름이 확인되지 않은 사망 ${roster.unnamedDeaths}명`));
    return sections.length > 0 ? sections : [emptyLine("아직 사망 기록이 없어요.")];
  }

  function daySection(heading: string, rows: HTMLElement[]): HTMLElement {
    const section = createElement("section", { className: "tm-day" });
    section.append(createElement("h5", { textContent: heading }), rowList(rows));
    return section;
  }

  return {
    element,
    update: (panels: SessionPanels) => show([panels.kills, panels.roster], () => build(panels)),
  };
}

export const createTerminalShell: ShellFactory = (tools) => {
  const strip = createElement("div", { className: "rd-strip" });
  const showStrip = createKeyedHost(strip);
  const sideTop = createElement("div", { className: "tm-top" });
  const mapButton = createElement("button", { type: "button", className: "tm-map-button", ariaLabel: "지도 크게 보기", title: "지도 크게 보기" });
  const showMap = createKeyedHost(mapButton);
  const line = createElement("div", { className: "tm-line" });
  const showLine = createKeyedHost(line);
  sideTop.append(mapButton, line);
  const status = createStatusTab(tools);
  const roster = createRosterTab(tools);
  const kills = createKillsTab();
  let scene: ShellScene | null = null;
  let bigMap: ReturnType<typeof createBigMap> | null = null;

  mapButton.addEventListener("click", () => {
    if (!scene?.panels.map) return;
    bigMap = createBigMap(tools);
    bigMap.update(scene);
    tools.openSheet({ title: "섬 지도", body: bigMap.element });
  });

  function drawBearings(current: ShellScene): void {
    const { day, time, survivors, total, place } = bearingsOf(current);
    showLine([day, time, survivors, place], () => [
      ...(day ? [text("tm-day-count", day, "b")] : []),
      ...(time ? [text("tm-time", time)] : []),
      ...(survivors ? [text("tm-survivors", `${survivors}명`)] : []),
      ...(place ? [placeTag(place)] : []),
    ]);
    const gauges = current.panels.gauges ?? [];
    showStrip([day, time, gauges, survivors, total, place], () => [
      ...(day || time ? [text("tm-day-count", [day, time].filter(Boolean).join("·"), "b")] : []),
      ...gauges.map((item) => text("rd-strip-item", `${item.label} ${item.value}`)),
      ...(survivors ? [text("tm-survivors", total === null ? `${survivors}명` : `${survivors}/${total}`)] : []),
      ...(place ? [text("tm-strip-place", place)] : []),
    ]);
  }

  return {
    drawer: { title: "섬 단말기", openLabel: "섬 단말기 열기" },
    strip,
    sideTop,
    update(next) {
      scene = next;
      const { panels } = next;
      mapButton.hidden = !panels.map;
      if (panels.map) {
        const { map } = panels;
        showMap(map, () => [drawIslandMap(map, false)]);
      }
      drawBearings(next);
      status.update(next);
      bigMap?.update(next);
      if (panels.roster) roster.update(panels.roster, next);
      kills.update(panels);
      return [
        { id: "status", label: "상태", body: status.element },
        ...(panels.roster ? [{ id: "roster", label: "명단", body: roster.element }] : []),
        ...(panels.kills ? [{ id: "kills", label: `기록 (${panels.kills.length})`, body: kills.element }] : []),
      ];
    },
    turnExtras: (turn: Turn, { panels }) => (turn.broadcasts ?? []).map((broadcast) => broadcastCard(broadcast, panels.roster?.total ?? null)),
    tone: ({ panels }) => TONES[factText(panels, "time-period") ?? ""] ?? null,
  };
};
