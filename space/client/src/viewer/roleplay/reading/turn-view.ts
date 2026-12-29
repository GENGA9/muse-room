// @ts-nocheck
import { createElement } from "../../desktop/dom";
import type { RoleplayArt } from "../art";
import type { Segment, SessionView, Turn } from "../contract";
import { segmentKey } from "../controller";
import { renderMarkdown } from "../markdown";
import { createFaceChip } from "./face-chip";
import { createLineIcon, type LineIconName } from "./line-icons";
import type { VoiceLine } from "./voice-line";

export interface TurnTools {
  canRewrite: boolean;
  rewindTo: { turnId: number; label: string; warning: string } | null;
  confirming: boolean;
  busy: boolean;
}

export interface TurnActions {
  rewrite(): void;
  askRewind(turnId: number | null): void;
  rewind(turnId: number): void;
}

export interface ThoughtOdds {
  chance: number;
  random(): number;
}

export interface TurnViewOptions {
  thoughtOdds?: ThoughtOdds;
  art: RoleplayArt;
  voice: VoiceLine;
  actions: TurnActions;
}

export interface TurnView {
  build(session: SessionView, turn: Turn, tools: TurnTools, extras: readonly HTMLElement[]): HTMLElement;
  markPlaying(playingKey: string | null): void;
  forget(): void;
}

const THOUGHT_COVER = { min: 6, max: 28, letter: 0.9 };
const THOUGHT_ODDS: ThoughtOdds = { chance: 0.3, random: () => Math.random() };
const THOUGHT_SHAKE_MS = 500;
const THOUGHT_REVEAL_MS = 800;
const QUOTED = /^\s*["“「『‘']/;

function toolButton(icon: LineIconName, label: string, disabled: boolean, onClick: () => void): HTMLButtonElement {
  const button = createElement("button", { type: "button", className: "rd-tool", disabled });
  button.append(createLineIcon(icon), createElement("span", { textContent: label }));
  button.addEventListener("click", onClick);
  return button;
}

export function buildPlayerLine(playerName: string, words: string): HTMLElement {
  const line = createElement("p", { className: "rd-act", textContent: words });
  line.setAttribute("aria-label", `${playerName || "나"}: ${words}`);
  return line;
}

export function createTurnView({ art, voice, actions, thoughtOdds = THOUGHT_ODDS }: TurnViewOptions): TurnView {
  const openThoughts = new Set<string>();
  const speeches = new Map<string, { box: HTMLElement; button: HTMLButtonElement; label: HTMLElement; icon: HTMLElement }>();

  function paintPlaying(key: string, playing: boolean): void {
    const speech = speeches.get(key);
    if (!speech || speech.box.dataset.playing === String(playing)) return;
    speech.box.dataset.playing = String(playing);
    speech.label.textContent = playing ? "멈추기" : "다시 듣기";
    speech.icon.replaceChildren(createLineIcon(playing ? "stop" : "play"));
  }

  function thoughtLine(key: string, name: string, words: string): HTMLElement {
    const button = createElement("button", { type: "button", className: "rd-thought" });
    const mark = createElement("span", { className: "rd-thought-mark", textContent: "♠" });
    mark.setAttribute("aria-hidden", "true");
    const cover = createElement("span", { className: "rd-thought-words" });
    const coverWidth = `${Math.min(THOUGHT_COVER.max, Math.max(THOUGHT_COVER.min, words.length)) * THOUGHT_COVER.letter}em`;
    button.append(mark, cover);
    const paint = () => {
      const open = openThoughts.has(key);
      button.setAttribute("aria-expanded", String(open));
      button.setAttribute("aria-label", open ? `${name}의 속마음: ${words}` : `${name}의 속마음 보기`);
      button.setAttribute("aria-disabled", String(open));
      button.title = open ? "" : "속마음 보기";
      cover.textContent = open ? words : "";
      cover.style.width = open ? "" : coverWidth;
    };
    const playBriefly = (effect: "shaking" | "revealing", duration: number) => {
      cover.dataset[effect] = "true";
      setTimeout(() => delete cover.dataset[effect], duration);
    };
    button.addEventListener("click", () => {
      if (openThoughts.has(key)) return;
      if (thoughtOdds.random() < thoughtOdds.chance) {
        openThoughts.add(key);
        paint();
        playBriefly("revealing", THOUGHT_REVEAL_MS);
      } else {
        playBriefly("shaking", THOUGHT_SHAKE_MS);
      }
    });
    paint();
    return button;
  }

  function speech(session: SessionView, turn: Turn, segment: Segment): HTMLElement {
    const name = segment.speaker || "대화";
    const box = createElement("div", { className: "rd-say" });
    const words = createElement("div", { className: "rd-say-words" });
    const head = createElement("div", { className: "rd-who" });
    head.append(createElement("b", { textContent: name }));
    if (voice.canPlay(turn, segment)) {
      const key = segmentKey(turn.id, segment.seq);
      const button = createElement("button", { type: "button", className: "rd-replay" });
      const icon = createElement("span", { className: "rd-replay-icon" });
      const label = createElement("span");
      button.append(icon, label);
      button.addEventListener("click", () => {
        if (voice.playingKey === key) voice.stop();
        else voice.playSegment(session, turn, segment);
      });
      head.append(button);
      speeches.set(key, { box, button, label, icon });
      paintPlaying(key, voice.playingKey === key);
    }
    const line = createElement("div", { className: "rd-line" });
    line.dataset.quoted = String(QUOTED.test(segment.text));
    renderMarkdown(line, segment.text);
    words.append(head, line);
    if (segment.thought) words.append(thoughtLine(`${turn.voiceKey ?? turn.id}:${segment.seq}`, name, segment.thought));
    box.append(createFaceChip(art, { name, portraits: [segment.portrait, ...(segment.portraitFallbacks ?? [])] }), words);
    return box;
  }

  function narration(segment: Segment): HTMLElement {
    const box = createElement("div", { className: "rd-narration" });
    renderMarkdown(box, segment.text);
    return box;
  }

  function toolRow(turnId: number, { canRewrite, rewindTo, confirming, busy }: TurnTools): HTMLElement | null {
    if (!canRewrite && !rewindTo) return null;
    const row = createElement("div", { className: "rd-tools" });
    if (confirming && rewindTo) {
      row.dataset.confirming = "true";
      row.setAttribute("role", "group");
      row.setAttribute("aria-label", "되돌리기 확인");
      row.append(
        createElement("span", { className: "rd-tools-ask", textContent: rewindTo.warning }),
        toolButton("rewind", "되돌리기", busy, () => actions.rewind(rewindTo.turnId)),
        toolButton("close", "취소", false, () => actions.askRewind(null)),
      );
      return row;
    }
    if (canRewrite) row.append(toolButton("rewrite", "이 답 다시 쓰기", busy, () => actions.rewrite()));
    if (rewindTo) row.append(toolButton("rewind", rewindTo.label, busy, () => actions.askRewind(turnId)));
    return row;
  }

  return {
    build(session, turn, tools, extras) {
      const article = createElement("article", { className: "rd-turn" });
      article.dataset.turn = String(turn.id);
      if (turn.playerText?.trim()) article.append(buildPlayerLine(session.playerName, turn.playerText));
      article.append(...turn.segments.map((segment) => (segment.kind === "speech" ? speech(session, turn, segment) : narration(segment))));
      article.append(...extras);
      for (const notice of turn.notices ?? []) {
        article.append(createElement("p", { className: "rd-notice", textContent: notice }));
      }
      const row = toolRow(turn.id, tools);
      if (row) article.append(row);
      return article;
    },
    markPlaying(playingKey) {
      for (const key of speeches.keys()) paintPlaying(key, key === playingKey);
    },
    forget() {
      speeches.clear();
      openThoughts.clear();
    },
  };
}
