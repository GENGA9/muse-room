// @ts-nocheck
import { createElement } from "../../desktop/dom";
import type { KillBroadcast, PanelPart, SessionPanels } from "../contract";
import { createPartStack, killNote } from "../parts";
import { row, rowList, text } from "../parts/pieces";
import { createKeyedHost } from "../reading/dom-sync";
import type { ShellFactory } from "./types";

const TAB_PARTS: readonly { id: string; label: string; parts: readonly PanelPart[] }[] = [
  {
    id: "now",
    label: "지금",
    parts: ["today", "vow", "moment", "party", "core", "rift", "gauges", "facts", "ledger", "map", "conditions", "bag", "allies", "intel"],
  },
  { id: "people", label: "명단", parts: ["roster"] },
  { id: "past", label: "기록", parts: ["memories", "kills", "past-days"] },
  { id: "me", label: "내 정보", parts: ["profile"] },
];

function stripWords(panels: SessionPanels): string[] {
  const facts = [...(panels.facts ?? []), ...(panels.facts ? [] : panels.ledger ?? [])].map((item) => `${item.label} ${item.text}`);
  const today = panels.today && [`${panels.today.items.length}개 중 ${panels.today.done}개 끝`];
  const memories = panels.memories && [`기억 ${panels.memories.remembered}/${panels.memories.slots.length}`];
  return [...(today ?? []), ...(memories ?? []), ...(panels.moment?.mood ? [panels.moment.mood] : []), ...facts].slice(0, 4);
}

function broadcastBox(items: readonly KillBroadcast[]): HTMLElement {
  const box = createElement("section", { className: "rd-broadcast", ariaLabel: "사망 소식" });
  box.append(rowList(items.map((item) => row({ main: item.victim.name, note: killNote(item), side: `생존 ${item.survivors}` }))));
  return box;
}

export const createCommonShell: ShellFactory = ({ art }) => {
  const strip = createElement("div", { className: "rd-strip" });
  const showStrip = createKeyedHost(strip);
  const tabs = TAB_PARTS.map(({ id, label, parts }) => ({ id, label, stack: createPartStack(parts, art) }));

  return {
    drawer: { title: "이야기 정보", openLabel: "이야기 정보 열기" },
    strip,
    update({ panels }) {
      const words = stripWords(panels);
      showStrip(words, () => words.map((word) => text("rd-strip-item", word)));
      return tabs.flatMap(({ id, label, stack }) => (stack.update(panels) > 0 ? [{ id, label, body: stack.element }] : []));
    },
    turnExtras: (turn) => (turn.broadcasts?.length ? [broadcastBox(turn.broadcasts)] : []),
  };
};
