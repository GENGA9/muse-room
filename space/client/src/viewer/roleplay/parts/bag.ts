// @ts-nocheck
import { createElement } from "../../desktop/dom";
import type { BagAction, BagPanel, BagUse } from "../contract";
import type { PlayerTools } from "../shells/types";
import { actionButton } from "./editor";
import { emptyLine, row, rowList, text } from "./pieces";

const USE_LABEL: Readonly<Record<BagUse, string>> = { eat: "먹기", drink: "마시기", use: "사용" };
const USE_WORDS: Readonly<Record<BagUse, string>> = { eat: "먹는다", drink: "마신다", use: "사용한다" };
const HANGUL_START = 0xac00;
const HANGUL_END = 0xd7a3;
const FINALS = 28;

export function useSentence({ name, use }: Pick<BagAction, "name" | "use">): string {
  const code = name.trim().charCodeAt(name.trim().length - 1);
  const isHangul = code >= HANGUL_START && code <= HANGUL_END;
  const particle = !isHangul ? "을(를)" : (code - HANGUL_START) % FINALS === 0 ? "를" : "을";
  return `${name}${particle} ${USE_WORDS[use]}`;
}

export const BAG_TITLE = "가방";
export const WEAPON_TITLE = "무기";

export interface BagControls {
  key(): unknown;
  rows(bag: BagPanel, busy: boolean, weaponSide: string | null): readonly HTMLElement[];
}

export function createBagControls(player: PlayerTools, redraw: () => void): BagControls {
  let asking: string | null = null;
  let working = false;
  let problem: string | null = null;

  const markOf = (action: BagAction, words: string) => `${action.index}:${words}`;

  function ask(mark: string | null): void {
    asking = mark;
    problem = null;
    redraw();
  }

  async function discard(action: BagAction, words: string, all: boolean): Promise<void> {
    if (working || !player.edit) return;
    working = true;
    redraw();
    problem = await player.edit({ kind: "discard", index: action.index, item: words, all });
    working = false;
    asking = null;
    redraw();
  }

  function question(action: BagAction, words: string, busy: boolean): HTMLElement {
    const line = createElement("li", { className: "pt-row pt-row-ask" });
    line.setAttribute("role", "group");
    line.setAttribute("aria-label", `${words} 버리기 확인`);
    const off = { disabled: busy || working, danger: true };
    const buttons = createElement("div", { className: "pt-actions" });
    buttons.append(
      ...(action.count > 1
        ? [actionButton("하나만", () => void discard(action, words, false), off), actionButton("모두", () => void discard(action, words, true), off)]
        : [actionButton("버리기", () => void discard(action, words, true), off)]),
      actionButton("취소", () => ask(null)),
    );
    const ending = createElement("div", { className: "pt-row-words" });
    ending.append(text("pt-row-main", `${words} — 버릴까요?`), text("pt-row-note", "이야기를 되돌리거나 답을 다시 쓰면 그때 가방으로 돌아와요.", "small"));
    line.append(ending, buttons);
    return line;
  }

  function itemRow(action: BagAction, words: string, busy: boolean): HTMLElement {
    if (asking === markOf(action, words)) return question(action, words, busy);
    const line = row({ main: words });
    const buttons = createElement("div", { className: "pt-actions" });
    const label = USE_LABEL[action.use];
    buttons.append(actionButton(label, () => player.fillInput(useSentence(action)), { name: `${action.name} ${label}`, disabled: busy }));
    if (player.edit) buttons.append(actionButton("버리기", () => ask(markOf(action, words)), { name: `${action.name} 버리기`, disabled: busy || working }));
    line.append(buttons);
    return line;
  }

  return {
    key: () => [asking, working, problem],
    rows({ weapon, items, actions = [] }, busy, weaponSide) {
      const things = actions.flatMap((action, at) => {
        const item = items[at];
        return item === undefined ? [] : [itemRow(action, item, busy)];
      });
      const failed = problem === null ? [] : [text("pt-editor-problem", problem, "p")];
      failed.forEach((line) => line.setAttribute("role", "alert"));
      return [
        ...(weapon ? [rowList([row({ main: weapon, side: weaponSide })]), createElement("h4", { className: "pt-title pt-title-inner", textContent: BAG_TITLE })] : []),
        ...(things.length > 0 ? [rowList(things)] : [emptyLine("가방이 비어 있어요.")]),
        ...failed,
      ];
    },
  };
}
