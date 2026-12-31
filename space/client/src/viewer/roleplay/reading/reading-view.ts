// @ts-nocheck
import { createElement } from "../../desktop/dom";
import { connectActionInput } from "../action-input";
import type { RoleplayArt } from "../art";
import type { PanelShell, PlayerEdit, SessionPanels, SessionView, Turn } from "../contract";
import { type RoleplaySnapshot, segmentKey } from "../controller";
import { createMusicControl } from "../music-control";
import { formatTurnCount, isSafeCoverUrl } from "../security";
import { shellFactoryFor } from "../shells";
import type { ShellScene, ShellSheet, ShellTab, ShellView } from "../shells/types";
import { type BackdropSource, createBackdrop, type StageTools } from "../stage-view";
import { createTextSizeControl } from "../text-size-control";
import { syncChildren } from "./dom-sync";
import { createLineIcon, type LineIconName } from "./line-icons";
import { buildPlayerLine, createTurnView, type TurnTools } from "./turn-view";
import { createTurnWindow, type Landing, type TurnEntry } from "./turn-window";
import { createVoiceLine, type PerformSegment } from "./voice-line";
import "./reading.css";

export interface ReadingActions {
  send(text: string, fromDraft: boolean): void;
  draft(text: string): void;
  retry(): void;
  rewind(turnId: number): void;
  leave(): void;
  showScene(): void;
  edit?: ((change: PlayerEdit) => Promise<string | null>) | undefined;
}

export interface ReadingViewOptions {
  art: RoleplayArt;
  stage?: StageTools | undefined;
  perform: PerformSegment | undefined;
  interrupt(): void;
  actions: ReadingActions;
  createHeaderAccessory?: (() => HTMLElement) | undefined;
  onExit?: (() => void) | undefined;
}

export interface ReadingView {
  element: HTMLElement;
  render(snapshot: RoleplaySnapshot, session: SessionView, panels: SessionPanels): void;
  silence(): void;
  enter(quietly: boolean): void;
  leave(): void;
  open(): void;
  close(): void;
  dispose(): void;
}

const NOTICE_MS = 6000;
const FLASH_MS = 900;
const KEPT_WRITING = " 직접 적은 메모와 지도 표시는 남고, 버린 물건은 그때 가방으로 돌아가요.";

function prefersStillness(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function hasOwnWriting({ map, roster, bag }: SessionPanels): boolean {
  return Boolean(map?.edit || roster?.noteMax || bag?.actions);
}

function railButton(icon: LineIconName, label: string, className = ""): HTMLButtonElement {
  const button = createElement("button", { type: "button", className: `rd-rail-button ${className}`.trim(), title: label });
  button.append(createLineIcon(icon), createElement("span", { textContent: label }));
  return button;
}

function iconButton(icon: LineIconName, label: string, className: string): HTMLButtonElement {
  const button = createElement("button", { type: "button", className: `rd-icon-button ${className}`, ariaLabel: label, title: label });
  button.append(createLineIcon(icon));
  return button;
}

function textMark(turn: Turn): string {
  return JSON.stringify([turn.id, turn.segments.map((segment) => segment.text)]);
}

function rewindTarget(session: SessionView): Turn | null {
  const answered = session.turns.filter((turn) => turn.segments.length > 0);
  const last = session.turns.at(-1);
  const unfinished = session.state !== "idle" || last?.segments.length === 0;
  return (unfinished ? answered.at(-1) : answered.at(-2)) ?? null;
}

export function createReadingView(options: ReadingViewOptions): ReadingView {
  const { art, actions } = options;
  const element = createElement("section", { className: "rp-screen rd-root", hidden: true, tabIndex: -1 });
  element.setAttribute("aria-label", "이야기");

  let shell: ShellView | null = null;
  let shellName: PanelShell | null = null;
  let sessionId: string | null = null;
  let shellSessionId: string | null = null;
  let snapshot: RoleplaySnapshot | null = null;
  let shownPanels: SessionPanels | null = null;
  let tabs: readonly ShellTab[] = [];
  let tabId = "";
  let confirmingTurnId: number | null = null;
  let opened = false;
  let quietly = false;
  let unheardTurnId: number | null = null;
  let restoreFocus = false;
  let sheetOpener: Element | null = null;
  let drawerOpener: Element | null = null;
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;
  let shownPending: string | null = null;
  let flashTimer: ReturnType<typeof setTimeout> | undefined;
  const knownText = new Set<string>();

  const voice = createVoiceLine({
    perform: options.perform,
    interrupt: options.interrupt,
    onChange: (key) => turns.markPlaying(key),
  });
  const turns = createTurnView({
    art,
    voice,
    actions: {
      rewrite: () => actions.retry(),
      askRewind(turnId) {
        confirmingTurnId = turnId;
        redraw();
      },
      rewind(turnId) {
        confirmingTurnId = null;
        actions.rewind(turnId);
      },
    },
  });

  const rail = createElement("nav", { className: "rd-rail", ariaLabel: "이야기 도구" });
  const brand = createElement("b", { className: "rd-brand", textContent: "MUSE ROOM" });
  const storiesButton = railButton("stories", "이야기 목록");
  const sceneButton = railButton("scene", "장면 보기", "rd-to-scene");
  const soundButton = railButton("sound", "소리");
  const rewindButton = railButton("rewind", "되돌리기");
  const fullscreenButton = railButton("fullscreen", "전체 화면");
  const canFullscreen = Boolean(document.fullscreenEnabled) && typeof element.requestFullscreen === "function";
  const railEnd = createElement("div", { className: "rd-rail-end" });
  rail.append(brand, storiesButton, sceneButton, ...(art.track ? [soundButton] : []), rewindButton, ...(canFullscreen ? [fullscreenButton] : []), railEnd);

  const title = createElement("b", { className: "rd-title" });
  const phoneBar = createElement("header", { className: "rd-phone-bar" });
  const phoneStories = iconButton("stories", "이야기 목록", "rd-phone-stories");
  const phoneScene = iconButton("scene", "장면 보기", "rd-to-scene");
  const phoneRewind = iconButton("rewind", "되돌리기", "rd-phone-rewind");
  const phoneEnd = createElement("div", { className: "rd-phone-end" });
  phoneBar.append(phoneStories, title, phoneRewind, phoneScene, phoneEnd);
  if (options.createHeaderAccessory) phoneEnd.append(options.createHeaderAccessory());
  if (options.onExit) {
    const exit = iconButton("close", "롤플레잉 닫기", "rd-exit");
    exit.addEventListener("click", () => options.onExit?.());
    phoneEnd.append(exit);
  }

  const sky = createElement("div", { className: "rd-sky" });
  sky.setAttribute("aria-hidden", "true");
  const backdrop = createBackdrop(sky, options.stage);
  const stripHost = createElement("div", { className: "rd-slot rd-strip-slot" });
  const mastheadHost = createElement("div", { className: "rd-slot rd-masthead-slot" });
  const footerHost = createElement("div", { className: "rd-slot rd-footer-slot" });

  const pendingHost = createElement("div", { className: "rd-pending" });
  const waiting = createElement("p", { className: "rd-waiting", hidden: true });
  waiting.setAttribute("role", "status");
  const dots = createElement("span", { className: "rp-waiting-dots" });
  dots.setAttribute("aria-hidden", "true");
  dots.append(createElement("i"), createElement("i"), createElement("i"));
  waiting.append(dots, createElement("span", { textContent: "이야기를 이어가고 있어요…" }));
  const failed = createElement("div", { className: "rd-failed", hidden: true });
  failed.setAttribute("role", "alert");
  const failedText = createElement("p");
  const retryButton = createElement("button", { type: "button", className: "rd-send rd-retry", textContent: "다시 시도" });
  failed.append(failedText, retryButton);
  const tail = createElement("div", { className: "rd-tail" });
  tail.append(pendingHost, waiting, failed);
  const flow = createTurnWindow(tail);

  const toast = createElement("p", { className: "rd-toast", hidden: true });
  toast.setAttribute("role", "status");
  const drawerButton = iconButton("panel", "정보 열기", "rd-drawer-button");

  const dock = createElement("div", { className: "rd-dock" });
  const problem = createElement("p", { className: "rd-problem", hidden: true });
  problem.setAttribute("role", "alert");
  const choices = createElement("div", { className: "rd-choices" });
  const form = createElement("form", { className: "rd-form" });
  const input = createElement("input", {
    type: "text",
    className: "rd-input",
    placeholder: "행동을 입력하세요…",
    ariaLabel: "행동이나 대사 입력",
    autocomplete: "off",
  });
  const sendButton = createElement("button", { type: "submit", className: "rd-send", textContent: "전송" });
  const settingsButton = iconButton("settings", "화면 설정", "rd-settings-button");
  form.append(input, sendButton, settingsButton);

  const settings = createElement("section", { className: "rd-settings", ariaLabel: "화면 설정", hidden: true });
  const textSizeControl = createTextSizeControl();
  const musicControl = art.track ? createMusicControl() : null;
  settings.append(...(musicControl ? [musicControl.element] : []), textSizeControl.element);

  const main = createElement("div", { className: "rd-main" });
  dock.append(problem, choices, form, drawerButton, settings);
  const flash = createElement("div", { className: "rd-flash", hidden: true });
  flash.setAttribute("aria-hidden", "true");
  main.append(sky, mastheadHost, flow.element, toast, dock, footerHost);

  const side = createElement("aside", { className: "rd-side" });
  const sideHead = createElement("div", { className: "rd-side-head" });
  const sideTitle = createElement("b");
  const sideClose = iconButton("close", "닫기", "rd-side-close");
  sideHead.append(sideTitle, sideClose);
  const sideTopHost = createElement("div", { className: "rd-slot rd-side-top" });
  const tabRow = createElement("div", { className: "rd-tabs" });
  tabRow.setAttribute("role", "tablist");
  const tabBodies = createElement("div", { className: "rd-tab-bodies" });
  side.append(sideHead, sideTopHost, tabRow, tabBodies);

  const sheet = createElement("section", { className: "rd-sheet", hidden: true });
  sheet.setAttribute("role", "dialog");
  sheet.setAttribute("aria-modal", "true");
  const sheetHead = createElement("div", { className: "rd-side-head" });
  const sheetTitle = createElement("b");
  const sheetClose = iconButton("close", "닫기", "rd-sheet-close");
  sheetHead.append(sheetTitle, sheetClose);
  const sheetBody = createElement("div", { className: "rd-sheet-body" });
  const sheetCard = createElement("div", { className: "rd-sheet-card" });
  sheetCard.append(sheetHead, sheetBody);
  sheet.append(sheetCard);

  const body = createElement("div", { className: "rd-body" });
  body.append(main, side);
  element.append(rail, phoneBar, stripHost, body, sheet, flash);
  if (options.createHeaderAccessory) railEnd.append(options.createHeaderAccessory());

  function redraw(): void {
    if (snapshot) snapshot = { ...snapshot, draft: input.value };
    if (snapshot?.session && shownPanels) draw(snapshot, snapshot.session, shownPanels, { kind: "stay" });
  }

  function setDrawer(open: boolean): void {
    if ((element.dataset.drawer === "open") === open) return;
    element.dataset.drawer = open ? "open" : "closed";
    drawerButton.setAttribute("aria-expanded", String(open));
    if (open) {
      drawerOpener = document.activeElement;
      sideClose.focus({ preventScroll: true });
      return;
    }
    const opener = drawerOpener;
    drawerOpener = null;
    if (document.activeElement !== input) focusFirst([opener, drawerButton, element]);
  }

  function focusFirst(places: readonly (Element | null)[]): void {
    for (const place of places) {
      if (!place || place === document.body || !("focus" in place) || typeof place.focus !== "function") continue;
      place.focus({ preventScroll: true });
      if (document.activeElement === place) return;
    }
  }

  function followWidth(): void {
    if (element.getClientRects().length === 0) return;
    const floats = sideClose.getClientRects().length > 0;
    const isOpen = element.dataset.drawer === "open";
    if (floats === isOpen) return;
    const focused = document.activeElement;
    if (isOpen) forgetDrawer();
    const isLost = isOpen ? focused === null || focused === document.body || focused === sideClose : side.contains(focused);
    if (isLost) element.focus({ preventScroll: true });
  }

  function forgetDrawer(): void {
    drawerOpener = null;
    element.dataset.drawer = "closed";
    drawerButton.setAttribute("aria-expanded", "false");
  }

  function setSettings(open: boolean): void {
    settings.hidden = !open;
    settingsButton.setAttribute("aria-expanded", String(open));
    soundButton.setAttribute("aria-expanded", String(open));
  }

  function openSheet({ title: heading, body: content }: ShellSheet): void {
    sheetOpener = document.activeElement;
    sheetTitle.textContent = heading;
    sheet.setAttribute("aria-label", heading);
    sheetBody.replaceChildren(content);
    sheet.hidden = false;
    setBehindInert(true);
    sheetClose.focus();
  }

  function setBehindInert(inert: boolean): void {
    for (const part of [rail, phoneBar, stripHost, body]) part.inert = inert;
  }

  function closeSheet(): void {
    if (sheet.hidden) return;
    sheet.hidden = true;
    setBehindInert(false);
    sheetBody.replaceChildren();
    if (sheetOpener && "focus" in sheetOpener && typeof sheetOpener.focus === "function") sheetOpener.focus();
    sheetOpener = null;
  }

  function closeLayers(): void {
    closeSheet();
    setSettings(false);
    forgetDrawer();
  }

  function hideNotices(): void {
    clearTimeout(noticeTimer);
    clearTimeout(flashTimer);
    toast.hidden = true;
    flash.hidden = true;
  }

  function startClean(): void {
    shell = null;
    shellName = null;
    shownPending = null;
    pendingHost.replaceChildren();
    closeLayers();
    hideNotices();
  }

  function selectTab(id: string): void {
    tabId = id;
    drawTabs(tabs);
  }

  const tabButtons = new Map<string, HTMLButtonElement>();

  function drawTabs(next: readonly ShellTab[]): void {
    tabs = next;
    if (!tabs.some((tab) => tab.id === tabId)) tabId = tabs[0]?.id ?? "";
    tabRow.hidden = tabs.length < 2;
    syncChildren(tabRow, tabs.map((tab) => {
      let button = tabButtons.get(tab.id);
      if (!button) {
        button = createElement("button", { type: "button", className: "rd-tab" });
        button.setAttribute("role", "tab");
        button.addEventListener("click", () => selectTab(tab.id));
        tabButtons.set(tab.id, button);
      }
      if (button.textContent !== tab.label) button.textContent = tab.label;
      button.setAttribute("aria-selected", String(tab.id === tabId));
      button.tabIndex = tab.id === tabId ? 0 : -1;
      return button;
    }));
    for (const tab of tabs) {
      tab.body.hidden = tab.id !== tabId;
      tab.body.setAttribute("role", "tabpanel");
      tab.body.setAttribute("aria-label", tab.label);
    }
    syncChildren(tabBodies, tabs.map((tab) => tab.body));
  }

  function fillInput(words: string): void {
    if (input.disabled) return;
    const written = input.value.trimEnd();
    if (!written.endsWith(words)) {
      input.value = written ? `${written} ${words}` : words;
      actions.draft(input.value);
    }
    closeSheet();
    input.focus({ preventScroll: true });
    setDrawer(false);
    input.setSelectionRange?.(input.value.length, input.value.length);
  }

  function flashOnce(): void {
    if (prefersStillness()) return;
    clearTimeout(flashTimer);
    flash.hidden = false;
    flashTimer = setTimeout(() => {
      flash.hidden = true;
    }, FLASH_MS);
  }

  function useShell(name: PanelShell): ShellView {
    if (shell && shellName === name) return shell;
    shellName = name;
    shell = shellFactoryFor(name)({
      art,
      player: { fillInput, edit: actions.edit },
      openSheet,
      openDrawer(id) {
        if (id) selectTab(id);
        setDrawer(true);
      },
    });
    tabId = "";
    tabButtons.clear();
    element.dataset.shell = name;
    sideTitle.textContent = shell.drawer.title;
    side.setAttribute("aria-label", shell.drawer.title);
    drawerButton.ariaLabel = shell.drawer.openLabel;
    drawerButton.title = shell.drawer.openLabel;
    const slots = [[stripHost, shell.strip], [mastheadHost, shell.masthead], [sideTopHost, shell.sideTop], [footerHost, shell.footer]] as const;
    for (const [host, content] of slots) {
      host.replaceChildren(...(content ? [content] : []));
      host.hidden = !content;
    }
    return shell;
  }

  function drawBackdrop(session: SessionView): void {
    const background = art.background(session.location?.background);
    const candidates: BackdropSource[] = [];
    if (background) candidates.push({ url: background, blurred: false });
    if (isSafeCoverUrl(session.world.cover)) candidates.push({ url: session.world.cover!, blurred: true });
    void backdrop.show(candidates);
  }

  function toolsFor(session: SessionView, turn: Turn, index: number, busy: boolean): TurnTools {
    const last = index === session.turns.length - 1;
    const target = rewindTarget(session);
    const settled = session.state === "idle" && snapshot?.pendingActionText === null;
    const kept = shownPanels && hasOwnWriting(shownPanels) ? KEPT_WRITING : "";
    const here = !last && { turnId: turn.id, label: "여기로 되돌리기", warning: `이 뒤의 이야기가 사라져요. 되돌릴까요?${kept}` };
    const back = last && settled && target !== null && { turnId: target.id, label: "앞 턴으로 되돌리기", warning: `이 답이 사라져요. 되돌릴까요?${kept}` };
    const rewindTo = turn.segments.length > 0 ? here || back || null : null;
    return {
      canRewrite: last && settled && turn.playerText !== null && turn.segments.length > 0,
      rewindTo,
      confirming: rewindTo !== null && confirmingTurnId === turn.id,
      busy,
    };
  }

  function showToast(words: readonly string[]): void {
    if (words.length === 0) return;
    clearTimeout(noticeTimer);
    toast.textContent = words.join(" ");
    toast.hidden = false;
    noticeTimer = setTimeout(() => {
      toast.hidden = true;
    }, NOTICE_MS);
  }

  function playUnheard(session: SessionView): void {
    const turn = session.turns.at(-1);
    if (!opened || !turn || unheardTurnId !== turn.id) return;
    unheardTurnId = null;
    voice.playTurn(session, turn);
  }

  function receive(session: SessionView, fresh: ReadonlySet<string>): Landing {
    const last = session.turns.at(-1);
    const marks = session.turns.filter((turn) => turn.segments.length > 0).map(textMark);
    if (sessionId !== session.id) {
      const started = !quietly && last !== undefined && last.segments.some((segment) => fresh.has(segmentKey(last.id, segment.seq)));
      sessionId = session.id;
      if (shellSessionId !== null && shellSessionId !== session.id) startClean();
      shellSessionId = session.id;
      quietly = false;
      knownText.clear();
      flow.reset();
      turns.forget();
      confirmingTurnId = null;
      unheardTurnId = started && last ? last.id : null;
      for (const mark of marks) knownText.add(mark);
      return session.turns.length <= 1 ? { kind: "top" } : { kind: "end" };
    }
    const lastText = last && last.segments.length > 0 ? textMark(last) : null;
    const arrived = lastText !== null && !knownText.has(lastText);
    for (const mark of marks) knownText.add(mark);
    if (!arrived || !last) return { kind: "stay" };
    unheardTurnId = last.id;
    confirmingTurnId = null;
    if (last.broadcasts?.length) flashOnce();
    showToast([...(last.broadcasts ?? []).map((broadcast) => `사망: ${broadcast.victim.name}.`), ...(last.notices ?? [])]);
    return { kind: "start-of", id: String(last.id) };
  }

  function draw(current: RoleplaySnapshot, session: SessionView, panels: SessionPanels, landing: Landing): void {
    const view = useShell(panels.shell);
    const busy = current.sending || session.state === "waiting" || current.rewindingTurnId !== null;
    const scene: ShellScene = { session, panels, busy: busy || current.saving };
    element.dataset.theme = panels.theme;
    const tone = view.tone?.(scene) ?? null;
    if (tone) element.dataset.tone = tone;
    else delete element.dataset.tone;
    title.textContent = session.world.name;
    title.title = `${session.world.name} · ${formatTurnCount(session.turns.length - 1)}`;
    drawTabs(view.update(scene));
    const hasSide = tabs.length > 0 || view.sideTop !== undefined;
    side.hidden = !hasSide;
    drawerButton.hidden = !hasSide;
    drawBackdrop(session);

    const last = session.turns.at(-1);
    const rawPending = current.pendingActionText ?? (session.state !== "idle" ? session.pendingText ?? null : null);
    const pending = rawPending && !(last?.segments.length === 0 && last.playerText === rawPending) ? rawPending : null;
    if (pending !== shownPending) {
      shownPending = pending;
      pendingHost.replaceChildren(...(pending === null ? [] : [buildPlayerLine(session.playerName, pending)]));
    }
    const isWaiting = (session.state === "waiting" && !session.overdue) || (current.sending && current.pendingActionText !== null);
    waiting.hidden = !isWaiting;
    const hasFailed = session.state === "failed" || (session.state === "waiting" && Boolean(session.overdue));
    failed.hidden = !hasFailed;
    failedText.textContent = !hasFailed
      ? ""
      : session.overdue
        ? "답이 늦어지고 있어요. 더 기다리거나 다시 시도해 주세요."
        : session.problem || "답을 받지 못했어요. 다시 시도해 주세요.";
    retryButton.disabled = current.sending;

    problem.hidden = !current.error;
    problem.textContent = current.error ?? "";
    drawDock(current, session, busy, pending);

    const canGoBack = rewindTarget(session) !== null && !busyWithRewind(current);
    rewindButton.disabled = !canGoBack;
    phoneRewind.disabled = !canGoBack;

    const entries = session.turns.map((turn, index): TurnEntry => {
      const tools = toolsFor(session, turn, index, busy);
      return {
        id: String(turn.id),
        signature: JSON.stringify([turn, tools]),
        build: () => turns.build(session, turn, tools, view.turnExtras?.(turn, scene) ?? []),
      };
    });
    flow.sync(entries, landing);
    flow.settle();
  }

  function busyWithRewind(current: RoleplaySnapshot): boolean {
    return current.rewindingTurnId !== null || (current.sending && current.pendingActionText !== null);
  }

  function drawDock(current: RoleplaySnapshot, session: SessionView, busy: boolean, pending: string | null): void {
    const shown = session.state === "idle" && pending === null ? session.choices : [];
    choices.hidden = shown.length === 0;
    const key = JSON.stringify([shown, busy, session.revision]);
    if (choices.dataset.key !== key) {
      choices.dataset.key = key;
      choices.replaceChildren(...shown.map((choice) => {
        const button = createElement("button", { type: "button", className: "rd-choice", textContent: choice, disabled: busy });
        button.addEventListener("click", () => actions.send(choice, false));
        return button;
      }));
      choices.scrollLeft = 0;
    }
    if (input.value !== current.draft) input.value = current.draft;
    if (busy && document.activeElement === input) {
      restoreFocus = true;
      element.focus({ preventScroll: true });
    }
    input.disabled = busy;
    sendButton.disabled = busy;
    sendButton.textContent = busy && !session.overdue ? "전송 중…" : "전송";
    if (busy || !restoreFocus) return;
    restoreFocus = false;
    const coarse = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
    const elsewhere = document.activeElement !== document.body && document.activeElement !== element;
    if (opened && !coarse && !elsewhere) input.focus({ preventScroll: true });
  }

  connectActionInput({ form, input, sendButton }, {
    onDraft: (text) => actions.draft(text),
    onSubmit: (text) => actions.send(text, true),
  });

  for (const button of [storiesButton, phoneStories]) button.addEventListener("click", () => actions.leave());
  for (const button of [sceneButton, phoneScene]) button.addEventListener("click", () => actions.showScene());
  for (const button of [rewindButton, phoneRewind]) button.addEventListener("click", () => askToGoBack());
  soundButton.addEventListener("click", () => setSettings(Boolean(settings.hidden)));
  settingsButton.addEventListener("click", () => setSettings(Boolean(settings.hidden)));
  retryButton.addEventListener("click", () => actions.retry());
  drawerButton.addEventListener("click", () => setDrawer(true));
  sideClose.addEventListener("click", () => setDrawer(false));
  sheetClose.addEventListener("click", () => closeSheet());
  sheet.addEventListener("click", (event) => {
    if (event.target === sheet) closeSheet();
  });
  tabRow.addEventListener("keydown", (event) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    const next = tabs[(tabs.findIndex((tab) => tab.id === tabId) + step + tabs.length) % tabs.length];
    if (step === 0 || !next) return;
    event.preventDefault();
    selectTab(next.id);
    tabButtons.get(next.id)?.focus();
  });
  fullscreenButton.addEventListener("click", () => void toggleFullscreen());
  element.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.isComposing) return;
    if (!sheet.hidden) closeSheet();
    else if (!settings.hidden) setSettings(false);
    else if (element.dataset.drawer === "open") setDrawer(false);
    else return;
    event.stopPropagation();
  });

  function askToGoBack(): void {
    const session = snapshot?.session;
    const target = session ? rewindTarget(session) : null;
    if (!session || !target) return;
    const question = createElement("div", { className: "rd-ask" });
    const words = session.state === "idle" ? "마지막 턴을 지우고 그 앞으로 돌아갈까요?" : "기다리는 답을 버리고 그 앞으로 돌아갈까요?";
    const yes = createElement("button", { type: "button", className: "rd-send", textContent: "되돌리기" });
    yes.addEventListener("click", () => {
      closeSheet();
      actions.rewind(target.id);
    });
    const kept = shownPanels && hasOwnWriting(shownPanels) ? KEPT_WRITING : "";
    question.append(createElement("p", { textContent: `${words}${kept}` }), yes);
    openSheet({ title: "되돌리기", body: question });
  }

  async function toggleFullscreen(): Promise<void> {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await (element.parentElement ?? element).requestFullscreen();
    } catch {
      fullscreenButton.remove();
      showToast(["이 화면에서는 전체 화면을 쓸 수 없어요."]);
    }
  }

  function leaveFullscreen(): void {
    if (document.fullscreenElement && document.fullscreenElement === element.parentElement) void document.exitFullscreen().catch(() => undefined);
  }

  const widthObserver = typeof ResizeObserver === "function" ? new ResizeObserver(() => followWidth()) : null;

  return {
    element,
    render(current, session, panels) {
      const landing = receive(session, current.freshSegmentKeys);
      const sent = current.pendingActionText !== null && snapshot?.pendingActionText !== current.pendingActionText;
      const wentBack = snapshot?.session?.id === session.id && session.turns.length < snapshot.session.turns.length;
      snapshot = current;
      shownPanels = panels;
      draw(current, session, panels, landing.kind === "stay" && (sent || wentBack) ? { kind: "end" } : landing);
      if (sent) flow.land({ kind: "end" });
      playUnheard(session);
    },
    silence: () => voice.silence(),
    enter(quiet) {
      element.hidden = false;
      quietly = quiet;
    },
    leave() {
      if (element.hidden) return;
      element.hidden = true;
      sessionId = null;
      unheardTurnId = null;
      restoreFocus = false;
      hideNotices();
      closeLayers();
      leaveFullscreen();
    },
    open() {
      opened = true;
      textSizeControl.connect(() => flow.keepPlace());
      musicControl?.connect();
      flow.connect();
      widthObserver?.observe(element);
      if (snapshot?.session && !element.hidden) playUnheard(snapshot.session);
    },
    close() {
      opened = false;
      textSizeControl.disconnect();
      musicControl?.disconnect();
      flow.disconnect();
      widthObserver?.disconnect();
      restoreFocus = false;
      leaveFullscreen();
    },
    dispose() {
      voice.silence();
      textSizeControl.disconnect();
      musicControl?.disconnect();
      flow.disconnect();
      widthObserver?.disconnect();
      leaveFullscreen();
      clearTimeout(noticeTimer);
      clearTimeout(flashTimer);
      backdrop.clear();
    },
  };
}
