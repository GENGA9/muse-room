// @ts-nocheck
import { createElement } from "../../desktop/dom";
import type { RoleplayArt } from "../art";
import type { ConditionItem, KillRecord, PanelPart, SessionPanels } from "../contract";
import { createKeyedHost, syncChildren } from "../reading/dom-sync";
import { createFaceChip } from "../reading/face-chip";
import type { PlayerTools } from "../shells/types";
import { BAG_TITLE, createBagControls, WEAPON_TITLE } from "./bag";
import { dayLabel, emptyLine, factList, gauge, row, rowList, text } from "./pieces";
import "./parts.css";

export interface PartDrawing {
  title: string;
  value: unknown;
  build(): readonly HTMLElement[];
}

const SEVERITY_LABEL = { mild: "경미", moderate: "중간", severe: "심각" } as const;
const MARKER_LABEL = { note: "메모", supply: "물자", danger: "위험" } as const;

export function conditionText({ kind, part, text: description }: ConditionItem): string {
  const where = part ?? kind ?? "";
  return [where, description].filter(Boolean).join(" — ") || "알 수 없음";
}

export function killNote({ killer, cause }: KillRecord): string {
  return [killer ? `${killer.name}에게 당함` : "가해자 모름", ...(cause ? [cause] : [])].join(" · ");
}

function chip(art: RoleplayArt, person: { name: string; portrait: string | null }): HTMLElement {
  return createFaceChip(art, { name: person.name, portraits: [person.portrait] }, "rd-face-small");
}

function drawingOf(part: PanelPart, panels: SessionPanels, art: RoleplayArt): PartDrawing | null {
  const drawing = <T>(title: string, value: T | undefined, build: (value: T) => readonly HTMLElement[]): PartDrawing | null =>
    value === undefined ? null : { title, value, build: () => build(value) };
  const rows = <T>(items: readonly T[], draw: (item: T) => HTMLElement, empty: string): readonly HTMLElement[] =>
    items.length > 0 ? [rowList(items.map(draw))] : [emptyLine(empty)];

  switch (part) {
    case "broadcast":
    case "notices":
      return null;
    case "gauges":
      return drawing("수치", panels.gauges, (items) => items.map(gauge));
    case "facts":
      return drawing("지금", panels.facts, (items) => [factList(items)]);
    case "profile":
      return drawing("내 정보", panels.profile, (items) => {
        const written = items.filter((item) => item.text.trim());
        return written.length > 0 ? [factList(written)] : [emptyLine("적어 둔 정보가 없어요.")];
      });
    case "ledger":
      return drawing("장부", panels.ledger, (items) => [factList(items)]);
    case "conditions":
      return drawing("몸 상태", panels.conditions, (items) =>
        rows(items, (item) => {
          const line = row({ main: conditionText(item), side: item.severity && SEVERITY_LABEL[item.severity] });
          if (item.severity) line.dataset.severity = item.severity;
          return line;
        }, "다친 곳이 없어요."));
    case "bag":
      return drawing(BAG_TITLE, panels.bag, ({ weapon, items }) => [
        ...(weapon ? [rowList([row({ main: weapon, side: WEAPON_TITLE })])] : []),
        ...rows(items, (item) => row({ main: item }), "가방이 비어 있어요."),
      ]);
    case "allies":
      return drawing("동료", panels.allies, (items) =>
        rows(items, (item) => {
          const line = row({
            main: item.name, note: item.note, lead: chip(art, item),
            side: item.alive ? item.trust === null ? null : `신뢰 ${item.trust}` : "사망",
          });
          line.dataset.alive = String(item.alive);
          return line;
        }, "함께하는 사람이 없어요."));
    case "intel":
      return drawing("정보", panels.intel, (items) =>
        rows(items, (item) => row({ main: item.text, note: item.source, side: item.day === null ? null : dayLabel(item.day) }), "알아낸 정보가 없어요."));
    case "roster":
      return drawing("명단", panels.roster, (roster) => [
        text("pt-lead", `생존 ${roster.survivors} / ${roster.total}`, "p"),
        ...(roster.unnamedDeaths > 0 ? [emptyLine(`이름이 확인되지 않은 사망 ${roster.unnamedDeaths}명`)] : []),
        ...rows(roster.members, (member) => {
          const line = row({
            main: member.name, note: member.note,
            side: member.alive ? roster.hasScores && member.score !== null ? String(member.score) : null : "사망",
          });
          line.dataset.alive = String(member.alive);
          return line;
        }, "명단이 비어 있어요."),
      ]);
    case "kills":
      return drawing("사망 기록", panels.kills, (items) =>
        rows([...items].reverse(), (item) => row({ main: item.victim.name, note: killNote(item), side: dayLabel(item.day) }), "아직 기록이 없어요."));
    case "map":
      return drawing("지도", panels.map, ({ current, places, markers }) => [
        text("pt-lead", current ? `지금 ${current.name}` : "지금 있는 곳을 알 수 없어요.", "p"),
        createPlaceChips(places, current?.id ?? null),
        ...(markers.length > 0 ? [rowList(markers.map((marker) => row({
          main: marker.label ?? marker.note ?? "", note: marker.label ? marker.note : null, side: MARKER_LABEL[marker.kind],
        })))] : []),
      ]);
    case "today":
      return drawing("오늘", panels.today, ({ day, items, done, average }) => [
        text("pt-lead", [...(day === null ? [] : [dayLabel(day)]), `${items.length}개 중 ${done}개 끝`, ...(average === null ? [] : [`평균 ${average}점`])].join(" · "), "p"),
        ...rows(items, (item) => {
          const line = row({ main: item.text, note: item.note, side: item.score === null ? "아직" : `${item.score}점` });
          line.dataset.done = String(item.score !== null);
          return line;
        }, "오늘 할 일이 없어요."),
      ]);
    case "vow":
      return drawing("한마디", panels.vow, (vow) => [
        text("pt-quote", vow.text, "p"),
        text("pt-lead", `${vow.count}번${vow.marks > 0 ? ` ${"｜".repeat(vow.marks)}` : ""}`, "p"),
      ]);
    case "past-days":
      return drawing("이전", panels.pastDays, (days) =>
        rows(days, (item) => row({ main: item.remark ?? "적어 둔 말이 없어요.", note: dayLabel(item.day), side: item.score === null ? null : `${item.score}점` }), "지난 기록이 없어요."));
    case "memories":
      return drawing("기억", panels.memories, ({ slots, remembered }) => [
        text("pt-lead", `${slots.length}칸 중 ${remembered}칸 기억됨`, "p"),
        rowList(slots.map((slot) => {
          const line = row({ main: slot.text ?? "아직 꺼내지 않은 이야기", note: slot.label });
          line.dataset.done = String(slot.text !== null);
          return line;
        })),
      ]);
    case "moment":
      return drawing("바로 지금", panels.moment, (moment) => [
        text("pt-quote", moment.text ?? "아직 알 수 없어요.", "p"),
        ...([moment.place, moment.mood].some(Boolean) ? [text("pt-lead", [moment.place, moment.mood].filter(Boolean).join(" · "), "p")] : []),
      ]);
    case "party":
      return drawing("일행", panels.party, (members) =>
        rows(members, (member) => {
          const line = row({
            main: member.name, note: [member.epithet, member.state].filter(Boolean).join(" · "), side: member.attitudeLabel, lead: chip(art, member),
          });
          if (member.attitude) line.dataset.attitude = member.attitude;
          return line;
        }, "일행이 없어요."));
    case "rift":
      return drawing("사이", panels.rift, (rift) => [gauge(rift)]);
    case "core":
      return drawing("핵", panels.core, (core) => [
        text("pt-lead", [core.name ?? "이름 없음", ...(core.stage ? [core.stage] : [])].join(" · "), "p"),
        gauge(core.power),
        gauge(core.control),
        ...(core.overreach ? [text("pt-warning", `힘이 제어보다 ${core.powerLead} 앞서 있어요.`, "p")] : []),
      ]);
  }
}

export function createPlaceChips(places: readonly { id: string; name: string }[], currentId: string | null): HTMLElement {
  const list = createElement("ul", { className: "pt-places" });
  list.append(...places.map((place) => {
    const item = createElement("li", { textContent: place.name });
    if (place.id === currentId) item.setAttribute("aria-current", "location");
    return item;
  }));
  return list;
}

export interface PartStack {
  element: HTMLElement;
  update(panels: SessionPanels, busy?: boolean): number;
}

export interface PartStackWords {
  weaponSide?(panels: SessionPanels): string | null;
}

export function createPartStack(parts: readonly PanelPart[], art: RoleplayArt, player?: PlayerTools, words: PartStackWords = {}): PartStack {
  const element = createElement("div", { className: "pt-stack" });
  let shownPanels: SessionPanels | null = null;
  let isBusy = false;
  const bagControls = player ? createBagControls(player, () => {
    if (shownPanels) draw(shownPanels);
  }) : null;
  const sections = parts.map((part) => {
    const section = createElement("section", { className: "pt-part" });
    section.dataset.part = part;
    const title = createElement("h4", { className: "pt-title" });
    const body = createElement("div", { className: "pt-body" });
    section.append(title, body);
    return { part, section, title, show: createKeyedHost(body) };
  });

  function draw(panels: SessionPanels): number {
    const shown = sections.flatMap(({ part, section, title, show }) => {
      const drawing = panels.parts.includes(part) ? drawingOf(part, panels, art) : null;
      if (!drawing) return [];
      const { bag } = panels;
      if (part === "bag" && bag?.actions && bagControls) {
        const weaponSide = words.weaponSide?.(panels) ?? null;
        title.textContent = bag.weapon ? WEAPON_TITLE : BAG_TITLE;
        show([bag, isBusy, weaponSide, bagControls.key()], () => bagControls.rows(bag, isBusy, weaponSide));
      } else {
        title.textContent = drawing.title;
        show(drawing.value, drawing.build);
      }
      return [section];
    });
    syncChildren(element, shown);
    return shown.length;
  }

  return {
    element,
    update(panels, busy = false) {
      shownPanels = panels;
      isBusy = busy;
      return draw(panels);
    },
  };
}
