// @ts-nocheck
import { createElement } from "../desktop/dom";
import { getTextSize } from "../home/text-size";
import { connectActionInput } from "./action-input";
import { createRoleplayArt, type RoleplayArt } from "./art";
import type { RoleplayApi, Segment, SessionSummary, SessionView, Stat, Turn, WorldSummary } from "./contract";
import { RoleplayController, type RoleplaySnapshot, segmentKey } from "./controller";
import { extractCardCoverArt, type WorldCoverArt } from "./cover";
import { createCoverElement } from "./cover-view";
import { formatChangeText } from "./format-value";
import { createIcon } from "./icons";
import { prepareImport } from "./import-file";
import { createPageRuler, type PageLayout } from "./page-ruler";
import { plainText, renderBlocks, renderMarkdown } from "./markdown";
import { createMusicPlayer, type MusicPlayerOptions } from "./music";
import { createMusicControl } from "./music-control";
import { createReadingView, type ReadingView } from "./reading/reading-view";
import { getStoryView, rememberStoryView, type StoryViewName } from "./reading/view-choice";
import { formatRelativeTime, formatTurnCount, isSafeCoverUrl, validateImportFile } from "./security";
import { type BackdropSource, createBackdrop, createFigure, type StageTools } from "./stage-view";
import { createStartScreen } from "./start-screen";
import { renderStatusPanel, summarizeStats } from "./stats-view";
import { fitChoices, fitPills } from "./story-fit";
import { createTextSizeControl } from "./text-size-control";
import { TypewriterManager } from "./typewriter";
import { buildScenePages, pageLimitForWidth, paginate, type ScenePage, SceneReader } from "./vn";
import { appendAddedMark, appendAuthor, createWarningList } from "./world-notes";
import "./roleplay.css";

export interface RoleplayPanelOptions {
  api: RoleplayApi;
  pollMs?: number;
  onSegment?(session: SessionView, turn: Turn, segment: Segment): void | Promise<void>;
  onInterrupt?(): void;
  onExit?(): void;
  createHeaderAccessory?(): HTMLElement;
  art?: RoleplayArt;
  stage?: StageTools;
  music?: MusicPlayerOptions;
  onImmersiveChange?(immersive: boolean): void;
}

export interface RoleplayPanel {
  element: HTMLElement;
  open(): void;
  close(): void;
  dispose(): void;
}

function createCloseButton(label: string, onClick: () => void): HTMLButtonElement {
  const button = createElement("button", { type: "button", className: "rp-icon-only-btn rp-sheet-close", title: "닫기", ariaLabel: label });
  button.append(createIcon("close"));
  button.addEventListener("click", onClick);
  return button;
}

export function createRoleplayPanel(options: RoleplayPanelOptions): RoleplayPanel {
  const root = createElement("div", { className: "rp-root" });
  const typewriter = new TypewriterManager();
  const art = options.art ?? createRoleplayArt();
  const reader = new SceneReader();

  let confirmingRemoveId: string | null = null;
  let openTurnMenuId: number | null = null;
  let confirmingRewindTurnId: number | null = null;
  let openSheet: "log" | "status" | null = null;
  let detailStatsOpen = false;
  let immersive = false;
  let shownPageKey: string | null = null;
  let figureReplyKey: string | null = null;
  let figurePageKey: string | null = null;
  let lastSessionId: string | null = null;
  let lastRenderedTurnCount = 0;
  let composeOpen = false;
  let restoreActionFocus = false;
  let lastChoiceTurnKey = "";
  let activeVoiceKey: string | null = null;
  let closedVoiceKey: string | null = null;
  let opened = false;
  let disposed = false;
  let lastLayoutKey = "";
  let shownPage: { turnId: number; seq: number | null; layoutKey: string } | null = null;
  let choicesStride: number | null = null;
  let reading: ReadingView | null = null;
  let shownScreen = "";
  let switchingView = false;
  let storyView = getStoryView();
  const playableTurns = new Set<string>();
  const importedCoverArt = new Map<string, WorldCoverArt>();

  function exitButtons(): HTMLButtonElement[] {
    const { onExit } = options;
    if (!onExit) return [];
    const button = createElement("button", { type: "button", className: "rp-icon-only-btn rp-exit", title: "닫기", ariaLabel: "롤플레잉 닫기" });
    button.append(createIcon("close"));
    button.addEventListener("click", () => onExit());
    return [button];
  }

  function headerAccessory(): HTMLElement[] {
    if (!options.createHeaderAccessory) return [];
    const slot = createElement("div", { className: "rp-header-accessory" });
    slot.append(options.createHeaderAccessory());
    return [slot];
  }

  const fileInput = createElement("input", {
    type: "file",
    accept: ".json,.png,application/json,image/png",
    hidden: true,
    ariaLabel: "세계 파일 선택",
  });

  const lobbyScreen = createElement("section", { className: "rp-screen rp-lobby", tabIndex: -1 });
  const lobbyHeader = createElement("header", { className: "rp-header" });
  const lobbyTitle = createElement("h2", { className: "rp-title", textContent: "롤플레잉" });
  const importButton = createElement("button", { type: "button", className: "rp-btn rp-btn-secondary" });
  if (options.createHeaderAccessory) importButton.ariaLabel = "세계 파일 가져오기";
  importButton.append(createIcon("upload"), createElement("span", { textContent: "세계 파일 가져오기" }));
  const lobbyActions = createElement("div", { className: "rp-header-actions" });
  lobbyActions.append(importButton, ...headerAccessory(), ...exitButtons());
  lobbyHeader.append(lobbyTitle, lobbyActions, fileInput);

  const lobbyNotice = createElement("p", { className: "rp-banner rp-banner-notice", hidden: true });
  lobbyNotice.setAttribute("role", "status");
  const lobbyError = createElement("p", { className: "rp-banner rp-banner-error", hidden: true });
  lobbyError.setAttribute("role", "alert");
  const lobbyWarnings = createElement("div", { hidden: true });

  const lobbyScroll = createElement("div", { className: "rp-scroll" });
  const sessionsSection = createElement("section", { className: "rp-section" });
  sessionsSection.append(createElement("h3", { className: "rp-section-title", textContent: "이어하기" }));
  const sessionsList = createElement("div", { className: "rp-session-list" });
  sessionsSection.append(sessionsList);

  const worldsSection = createElement("section", { className: "rp-section" });
  worldsSection.append(createElement("h3", { className: "rp-section-title", textContent: "새 이야기" }));
  const worldsGrid = createElement("div", { className: "rp-world-grid" });
  worldsSection.append(worldsGrid);

  lobbyScroll.append(lobbyNotice, lobbyWarnings, lobbyError, sessionsSection, worldsSection);
  lobbyScreen.append(lobbyHeader, lobbyScroll);

  const startScreen = createStartScreen({
    art,
    coverArt: (worldId) => importedCoverArt.get(worldId),
    headerExtras: () => [...headerAccessory(), ...exitButtons()],
    onBack: () => controller.showLobby(),
    onStart: (input) => void controller.startWorld(input),
  });

  const storyScreen = createElement("section", { className: "rp-screen rp-story", hidden: true, tabIndex: -1 });
  const backdropHost = createElement("div", { className: "rp-backdrop" });
  backdropHost.setAttribute("aria-hidden", "true");
  const backdrop = createBackdrop(backdropHost, options.stage);

  const storyHeader = createElement("header", { className: "rp-header rp-story-header" });
  const storyBackBtn = createElement("button", { type: "button", className: "rp-icon-btn rp-story-back", ariaLabel: "목록으로" });
  storyBackBtn.append(createIcon("back"), createElement("span", { textContent: "목록으로" }));
  const storyTitleGroup = createElement("div", { className: "rp-story-title-group" });
  const storyTitle = createElement("h2", { className: "rp-title" });
  const storyMeta = createElement("span", { className: "rp-story-meta" });
  storyTitleGroup.append(storyTitle, storyMeta);
  const logButton = createElement("button", { type: "button", className: "rp-icon-btn rp-sheet-toggle rp-log-toggle", textContent: "기록" });
  const statusButton = createElement("button", { type: "button", className: "rp-icon-btn rp-sheet-toggle rp-status-toggle", textContent: "상태창" });
  const readingButton = createElement("button", { type: "button", className: "rp-icon-btn rp-to-reading", ariaLabel: "읽기 보기", hidden: true });
  readingButton.append(createElement("span", { textContent: "읽기" }), createElement("span", { className: "rp-to-reading-rest", textContent: " 보기" }));
  storyHeader.append(storyBackBtn, storyTitleGroup, readingButton, logButton, statusButton, ...headerAccessory(), ...exitButtons());

  const hud = createElement("button", { type: "button", className: "rp-hud", ariaLabel: "상태창 열기" });

  const stageArea = createElement("div", { className: "rp-stage-area" });
  const figureHost = createElement("div", { className: "rp-figure" });
  const figure = createFigure(figureHost, options.stage);
  const stageOverlay = createElement("div", { className: "rp-stage-overlay" });
  const changesRow = createElement("div", { className: "rp-changes" });
  const failBox = createElement("div", { className: "rp-failed-box", hidden: true });
  failBox.setAttribute("role", "alert");
  const failText = createElement("p", { className: "rp-failed-text" });
  const retryButton = createElement("button", { type: "button", className: "rp-btn rp-btn-primary rp-btn-small" });
  retryButton.append(createIcon("retry"), createElement("span", { textContent: "다시 시도" }));
  failBox.append(failText, retryButton);
  const choicesBar = createElement("div", { className: "rp-choices" });
  const choicesMore = createElement("button", {
    type: "button",
    className: "rp-choices-more",
    textContent: "아래에 선택지가 더 있어요",
    hidden: true,
  });
  stageOverlay.append(failBox, choicesBar, choicesMore);
  stageArea.append(figureHost, stageOverlay);

  const talk = createElement("div", { className: "rp-talk" });
  const storyError = createElement("p", { className: "rp-banner rp-banner-error", hidden: true });
  storyError.setAttribute("role", "alert");
  const dialogue = createElement("div", { className: "rp-dialogue", tabIndex: 0 });
  const nameplate = createElement("b", { className: "rp-nameplate", hidden: true });
  const pageText = createElement("div", { className: "rp-page" });
  pageText.setAttribute("aria-live", "polite");
  const pageFooter = createElement("div", { className: "rp-page-footer" });
  const previousButton = createElement("button", { type: "button", className: "rp-page-btn rp-page-prev", textContent: "이전" });
  const pageCounter = createElement("span", { className: "rp-page-count" });
  const waitingBox = createElement("span", { className: "rp-waiting", hidden: true });
  waitingBox.setAttribute("role", "status");
  const waitingDots = createElement("span", { className: "rp-waiting-dots" });
  waitingDots.setAttribute("aria-hidden", "true");
  waitingDots.append(createElement("i"), createElement("i"), createElement("i"));
  waitingBox.append(waitingDots, createElement("span", { textContent: "이야기를 이어가고 있어요…" }));
  const skipButton = createElement("button", { type: "button", className: "rp-page-btn rp-page-skip", textContent: "끝으로" });
  const nextButton = createElement("button", { type: "button", className: "rp-page-btn rp-page-next", textContent: "다음 ▼" });
  pageFooter.append(previousButton, pageCounter, waitingBox, skipButton, nextButton);
  dialogue.append(nameplate, pageText, pageFooter);

  const composeToggle = createElement("button", {
    type: "button",
    className: "rp-btn rp-btn-secondary rp-compose-toggle",
    textContent: "직접 쓰기",
  });

  const inputForm = createElement("form", { className: "rp-input-form" });
  const composeClose = createElement("button", {
    type: "button",
    className: "rp-icon-only-btn rp-compose-close",
    title: "직접 쓰기 접기",
    ariaLabel: "직접 쓰기 접기",
  });
  composeClose.append(createIcon("close"));
  const actionInput = createElement("input", {
    type: "text",
    className: "rp-input rp-action-input",
    placeholder: "행동이나 대사를 적어 주세요",
    ariaLabel: "행동이나 대사 입력",
    autocomplete: "off",
  });
  const sendButton = createElement("button", { type: "submit", className: "rp-btn rp-btn-primary", textContent: "보내기" });
  inputForm.append(composeClose, actionInput, sendButton);
  talk.append(storyError, changesRow, dialogue, composeToggle, inputForm);

  const logSheet = createElement("section", { className: "rp-sheet rp-log", ariaLabel: "기록", hidden: true });
  const logHeader = createElement("div", { className: "rp-sheet-header" });
  logHeader.append(createElement("h3", { textContent: "기록" }), createCloseButton("기록 닫기", () => showSheet(null)));
  const feed = createElement("div", { className: "rp-feed" });
  feed.setAttribute("role", "log");
  logSheet.append(logHeader, feed);

  const statusSheet = createElement("section", { className: "rp-sheet rp-status", ariaLabel: "상태창", hidden: true });
  const statusHeader = createElement("div", { className: "rp-sheet-header" });
  const statsPlayerBadge = createElement("span", { className: "rp-player-badge" });
  statusHeader.append(createElement("h3", { textContent: "상태창" }), statsPlayerBadge, createCloseButton("상태창 닫기", () => showSheet(null)));
  const statsBody = createElement("div", { className: "rp-stats-body" });
  const textSizeControl = createTextSizeControl();
  const music = art.track ? createMusicPlayer(options.music) : null;
  const musicControl = art.track ? createMusicControl() : null;
  statusSheet.append(statusHeader, textSizeControl.element, ...(musicControl ? [musicControl.element] : []), statsBody);

  storyScreen.append(backdropHost, storyHeader, hud, stageArea, talk, logSheet, statusSheet);

  root.append(lobbyScreen, startScreen.element, storyScreen);
  const ruler = createPageRuler(talk);

  function pageLayout(): PageLayout {
    const measured = ruler.layout();
    if (measured) return measured;
    const limit = pageLimitForWidth(root.clientWidth || 0, getTextSize() / 100);
    return { key: String(limit), split: (text) => paginate(text, limit) };
  }

  function readingView(): ReadingView {
    if (reading) return reading;
    reading = createReadingView({
      art,
      stage: options.stage,
      perform: options.onSegment,
      interrupt: () => options.onInterrupt?.(),
      createHeaderAccessory: options.createHeaderAccessory,
      onExit: options.onExit,
      actions: {
        send: (text, fromDraft) => void controller.sendAction(text, fromDraft),
        draft: (text) => controller.setDraft(text),
        retry: () => void controller.retrySession(),
        rewind: (turnId) => void controller.rewindToTurn(turnId),
        leave: () => controller.showLobby(),
        showScene: () => switchView("scene"),
        edit: options.api.edit ? (change) => controller.editStory(change) : undefined,
      },
    });
    root.append(reading.element);
    if (opened) reading.open();
    return reading;
  }

  function switchView(view: StoryViewName): void {
    stopVoice();
    storyView = view;
    rememberStoryView(view);
    openSheet = null;
    switchingView = true;
    render(controller.getSnapshot());
    switchingView = false;
  }

  function stopVoice(): void {
    activeVoiceKey = null;
    reading?.silence();
    options.onInterrupt?.();
  }

  function syncChoicesMore(): void {
    const more = !choicesBar.hidden && choicesBar.scrollHeight - choicesBar.scrollTop - choicesBar.clientHeight > 2;
    choicesBar.dataset.moreBelow = String(more);
    choicesMore.hidden = !more && choicesStride === null;
    choicesMore.dataset.idle = String(!more);
  }

  function fitStory(scrolledTo = choicesBar.scrollTop): void {
    if (storyScreen.hidden) return;
    storyScreen.dataset.choicesFit = "roomy";
    fitPills(hud);
    fitPills(changesRow);
    choicesStride = fitChoices({ story: storyScreen, bar: choicesBar, more: choicesMore });
    choicesBar.scrollTop = scrolledTo;
    fitPills(hud);
    fitPills(changesRow);
    syncChoicesMore();
    const figureHeight = figureHost.offsetHeight;
    stageArea.dataset.choicesCoverFace = String(!choicesBar.hidden && figureHeight > 0 &&
      choicesBar.getBoundingClientRect().top < figureHost.getBoundingClientRect().top + figureHeight * 0.28);
  }

  const controller = new RoleplayController({
    api: options.api,
    pollMs: options.pollMs,
    onInterrupt: () => stopVoice(),
    onChange: (snapshot) => render(snapshot),
  });

  importButton.addEventListener("click", () => {
    fileInput.value = "";
    fileInput.click();
  });

  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    const validationError = validateImportFile(file);
    if (validationError) {
      lobbyError.textContent = validationError;
      lobbyError.hidden = false;
      return;
    }
    controller.clearMessages();
    const jsonHintPromise = /\.json$/i.test(file.name) && typeof file.text === "function"
      ? file.text().then((text) => extractCardCoverArt(JSON.parse(text))).catch(() => null)
      : Promise.resolve(null);
    void Promise.all([prepareImport(file), jsonHintPromise])
      .then(async ([payload, coverHint]) => {
        const imported = await controller.importWorld(payload);
        if (imported && !imported.cover && coverHint) {
          importedCoverArt.set(imported.id, coverHint);
          render(controller.getSnapshot());
        }
      })
      .catch((error: unknown) => {
        lobbyError.textContent = error instanceof Error && error.message ? error.message : "파일을 읽지 못했어요.";
        lobbyError.hidden = false;
      });
  });

  storyBackBtn.addEventListener("click", () => {
    openTurnMenuId = null;
    confirmingRewindTurnId = null;
    openSheet = null;
    controller.showLobby();
  });

  readingButton.addEventListener("click", () => switchView("reading"));
  logButton.addEventListener("click", () => showSheet(openSheet === "log" ? null : "log"));
  statusButton.addEventListener("click", () => showSheet(openSheet === "status" ? null : "status"));
  hud.addEventListener("click", () => showSheet(openSheet === "status" ? null : "status"));
  storyScreen.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.isComposing || openSheet === null) return;
    event.stopPropagation();
    showSheet(null);
  });

  function advance(): void {
    if (shownPageKey !== null && typewriter.revealNow(shownPageKey)) return;
    if (reader.next()) render(controller.getSnapshot());
  }

  stageArea.addEventListener("click", (event) => {
    const target = event.target as Element;
    if (!target.closest("button") && !target.closest("input")) advance();
  });
  dialogue.addEventListener("click", (event) => {
    const target = event.target as Element;
    if (!target.closest("button") && !target.closest("input")) advance();
  });
  dialogue.addEventListener("keydown", (event) => {
    if (event.target !== dialogue || (event.key !== "Enter" && event.key !== " ")) return;
    event.preventDefault();
    advance();
  });
  nextButton.addEventListener("click", () => {
    if (reader.next()) render(controller.getSnapshot());
  });
  previousButton.addEventListener("click", () => {
    if (reader.previous()) render(controller.getSnapshot());
  });
  skipButton.addEventListener("click", () => {
    if (reader.skipToEnd()) render(controller.getSnapshot());
  });
  retryButton.addEventListener("click", () => {
    void controller.retrySession();
  });
  choicesBar.addEventListener("scroll", () => syncChoicesMore());
  choicesMore.addEventListener("click", () => {
    choicesBar.scrollTop += choicesStride ?? choicesBar.clientHeight;
    syncChoicesMore();
  });
  composeToggle.addEventListener("click", () => {
    composeOpen = true;
    render(controller.getSnapshot());
    if (typeof actionInput.focus === "function") actionInput.focus({ preventScroll: true });
  });
  composeClose.addEventListener("click", () => {
    composeOpen = false;
    render(controller.getSnapshot());
  });

  connectActionInput({ form: inputForm, input: actionInput, sendButton }, {
    onDraft: (text) => controller.setDraft(text),
    onSubmit: (text) => {
      composeOpen = false;
      void controller.sendAction(text, true);
    },
  });

  function showSheet(sheet: "log" | "status" | null): void {
    openSheet = sheet;
    render(controller.getSnapshot());
    if (sheet === "log") feed.scrollTop = feed.scrollHeight;
  }

  function syncSheets(): void {
    logSheet.hidden = openSheet !== "log";
    statusSheet.hidden = openSheet !== "status";
    logButton.setAttribute("aria-expanded", String(openSheet === "log"));
    statusButton.setAttribute("aria-expanded", String(openSheet === "status"));
    hud.setAttribute("aria-expanded", String(openSheet === "status"));
  }

  function isNearBottom(): boolean {
    return feed.scrollHeight - feed.scrollTop - feed.clientHeight <= 64;
  }

  function renderSessionCard(summary: SessionSummary, removing: boolean): HTMLElement {
    const card = createElement("article", { className: "rp-session-card" });
    const openBtn = createElement("button", { type: "button", className: "rp-session-open" });
    const top = createElement("div", { className: "rp-session-top" });
    top.append(
      createElement("strong", { className: "rp-session-title", textContent: summary.title }),
      createElement("span", { className: "rp-session-world", textContent: summary.worldName }),
    );
    const lastLine = createElement("p", {
      className: "rp-session-line",
      textContent: plainText(summary.lastLine) || "아직 기록된 대사가 없어요.",
    });
    const meta = createElement("div", { className: "rp-session-meta" });
    meta.append(
      createElement("span", { textContent: formatTurnCount(summary.turnCount) }),
      createElement("span", { textContent: "·" }),
      createElement("time", { textContent: formatRelativeTime(summary.updatedAt) }),
    );
    openBtn.append(top, lastLine, meta);
    openBtn.addEventListener("click", () => {
      confirmingRemoveId = null;
      void controller.openSession(summary.id);
    });

    const actions = createElement("div", { className: "rp-session-actions" });
    if (confirmingRemoveId === summary.id) {
      const confirmBtn = createElement("button", {
        type: "button",
        className: "rp-btn rp-btn-danger rp-btn-small",
        textContent: "지우기",
        disabled: removing,
      });
      confirmBtn.addEventListener("click", () => {
        confirmingRemoveId = null;
        void controller.removeSession(summary.id);
      });
      const cancelBtn = createElement("button", {
        type: "button",
        className: "rp-btn rp-btn-secondary rp-btn-small",
        textContent: "취소",
      });
      cancelBtn.addEventListener("click", () => {
        confirmingRemoveId = null;
        render(controller.getSnapshot());
      });
      actions.append(confirmBtn, cancelBtn);
    } else {
      const delBtn = createElement("button", {
        type: "button",
        className: "rp-icon-only-btn",
        title: "이야기 지우기",
        ariaLabel: `${summary.title} 지우기`,
        disabled: removing,
      });
      delBtn.append(createIcon("trash"));
      delBtn.addEventListener("click", () => {
        confirmingRemoveId = summary.id;
        render(controller.getSnapshot());
      });
      actions.append(delBtn);
    }

    card.append(openBtn, actions);
    return card;
  }

  function renderWorldCard(world: WorldSummary): HTMLElement {
    const card = createElement("button", { type: "button", className: "rp-world-card" });
    const cover = createCoverElement(world, art, "rp-world-cover", importedCoverArt.get(world.id));
    const info = createElement("div", { className: "rp-world-info" });
    appendAddedMark(info, world);
    info.append(
      createElement("strong", { className: "rp-world-name", textContent: world.name }),
      createElement("p", { className: "rp-world-desc", textContent: world.description }),
    );
    appendAuthor(info, world, "rp-world-desc");
    if (world.tags.length > 0) {
      const tags = createElement("div", { className: "rp-tag-list" });
      for (const tag of world.tags.slice(0, 4)) {
        tags.append(createElement("span", { className: "rp-tag", textContent: tag }));
      }
      info.append(tags);
    }
    card.append(cover, info);
    card.addEventListener("click", () => controller.selectWorld(world));
    return card;
  }

  function renderLobby(snapshot: RoleplaySnapshot): void {
    importButton.disabled = snapshot.importing;
    lobbyNotice.hidden = !snapshot.notice;
    lobbyNotice.textContent = snapshot.notice ?? "";
    lobbyError.hidden = !snapshot.error;
    lobbyError.textContent = snapshot.error ?? "";
    lobbyWarnings.hidden = snapshot.importWarnings.length === 0;
    lobbyWarnings.replaceChildren(
      ...(snapshot.importWarnings.length ? [createWarningList(snapshot.importWarnings, true)] : []),
    );

    if (snapshot.loadingLobby && snapshot.sessions.length === 0 && snapshot.worlds.length === 0) {
      sessionsList.replaceChildren(createElement("p", { className: "rp-empty", textContent: "불러오는 중이에요…" }));
      worldsGrid.replaceChildren();
      return;
    }

    if (snapshot.sessions.length === 0) {
      sessionsList.replaceChildren(createElement("p", { className: "rp-empty", textContent: "진행 중인 이야기가 없어요." }));
    } else {
      sessionsList.replaceChildren(
        ...snapshot.sessions.map((item) => renderSessionCard(item, snapshot.removingSessionId === item.id)),
      );
    }

    if (snapshot.worlds.length === 0) {
      worldsGrid.replaceChildren(createElement("p", { className: "rp-empty", textContent: "등록된 세계가 아직 없어요." }));
    } else {
      worldsGrid.replaceChildren(...snapshot.worlds.map((world) => renderWorldCard(world)));
    }
  }

  function renderTurn(
    turn: Turn,
    snapshot: RoleplaySnapshot,
    label: string,
    canRewind: boolean,
    canRewrite: boolean,
    statKinds: ReadonlyMap<string, Stat["kind"]>,
  ): HTMLElement {
    const article = createElement("article", { className: "rp-turn" });

    const turnHead = createElement("div", { className: "rp-turn-head" });
    turnHead.append(createElement("span", { className: "rp-turn-label", textContent: label }));

    if (canRewind) {
      const menuWrap = createElement("div", { className: "rp-turn-menu-wrap" });
      const menuBtn = createElement("button", {
        type: "button",
        className: "rp-turn-menu-btn",
        title: "턴 메뉴",
        ariaLabel: `${label} 메뉴`,
      });
      menuBtn.setAttribute("aria-expanded", String(openTurnMenuId === turn.id));
      menuBtn.append(createIcon("more"));
      menuBtn.addEventListener("click", () => {
        if (openTurnMenuId === turn.id) {
          openTurnMenuId = null;
          confirmingRewindTurnId = null;
        } else {
          openTurnMenuId = turn.id;
          confirmingRewindTurnId = null;
        }
        render(controller.getSnapshot());
      });
      menuWrap.append(menuBtn);

      if (openTurnMenuId === turn.id) {
        const popover = createElement("div", { className: "rp-turn-popover" });
        if (confirmingRewindTurnId === turn.id) {
          popover.append(
            createElement("p", {
              className: "rp-rewind-confirm-text",
              textContent: "이 턴으로 되돌릴까요? 이후 기록은 사라져요.",
            }),
          );
          const row = createElement("div", { className: "rp-rewind-confirm-actions" });
          const yesBtn = createElement("button", {
            type: "button",
            className: "rp-btn rp-btn-danger rp-btn-small",
            textContent: "되돌리기",
            disabled: snapshot.rewindingTurnId !== null,
          });
          yesBtn.addEventListener("click", () => {
            openTurnMenuId = null;
            confirmingRewindTurnId = null;
            openSheet = null;
            void controller.rewindToTurn(turn.id);
          });
          const noBtn = createElement("button", {
            type: "button",
            className: "rp-btn rp-btn-secondary rp-btn-small",
            textContent: "취소",
          });
          noBtn.addEventListener("click", () => {
            confirmingRewindTurnId = null;
            render(controller.getSnapshot());
          });
          row.append(yesBtn, noBtn);
          popover.append(row);
        } else {
          const rewindBtn = createElement("button", {
            type: "button",
            className: "rp-popover-item",
          });
          rewindBtn.append(createIcon("rewind"), createElement("span", { textContent: "여기로 되돌리기" }));
          rewindBtn.addEventListener("click", () => {
            confirmingRewindTurnId = turn.id;
            render(controller.getSnapshot());
          });
          popover.append(rewindBtn);
          if (canRewrite) {
            const rewriteBtn = createElement("button", { type: "button", className: "rp-popover-item", disabled: snapshot.sending });
            rewriteBtn.append(createIcon("retry"), createElement("span", { textContent: "이 답 다시 쓰기" }));
            rewriteBtn.addEventListener("click", () => {
              openTurnMenuId = null;
              openSheet = null;
              void controller.retrySession();
            });
            popover.append(rewriteBtn);
          }
        }
        menuWrap.append(popover);
      }

      turnHead.append(menuWrap);
    }

    article.append(turnHead);

    if (turn.playerText !== null && turn.playerText.trim() !== "") {
      const playerBox = createElement("div", { className: "rp-player-turn" });
      playerBox.append(
        createElement("span", { className: "rp-player-tag", textContent: snapshot.session?.playerName || "내 행동" }),
        createElement("p", { className: "rp-player-text", textContent: turn.playerText }),
      );
      article.append(playerBox);
    }

    for (const segment of turn.segments) {
      const speech = segment.kind === "speech";
      const box = createElement("div", { className: speech ? "rp-speech" : "rp-narration" });
      if (speech) {
        const head = createElement("div", { className: "rp-speech-head" });
        head.append(createElement("b", { className: "rp-speaker", textContent: segment.speaker || "대화" }));
        if (segment.hasVoice) {
          const voiceTag = createElement("span", { className: "rp-voice-tag", title: "음성 대사" });
          voiceTag.append(createIcon("voice"));
          head.append(voiceTag);
        }
        box.append(head);
      }
      const textEl = createElement("div", { className: speech ? "rp-speech-text" : "rp-narration-text" });
      renderMarkdown(textEl, segment.text);
      box.append(textEl);
      article.append(box);
    }

    if (turn.changes.length > 0) {
      const changes = createElement("div", { className: "rp-changes" });
      changes.append(...changePills(turn, statKinds));
      article.append(changes);
    }

    return article;
  }

  function changePills(turn: Turn, statKinds: ReadonlyMap<string, Stat["kind"]>): HTMLElement[] {
    return turn.changes.map((change) => {
      const text = formatChangeText(change, statKinds.get(change.id));
      return createElement("span", { className: "rp-change-pill", textContent: text, title: text });
    });
  }

  function renderPendingTurn(label: string, playerName: string, text: string): HTMLElement {
    const article = createElement("article", { className: "rp-turn rp-turn-pending" });
    const turnHead = createElement("div", { className: "rp-turn-head" });
    turnHead.append(createElement("span", { className: "rp-turn-label", textContent: label }));
    const playerBox = createElement("div", { className: "rp-player-turn" });
    playerBox.append(
      createElement("span", { className: "rp-player-tag", textContent: playerName || "내 행동" }),
      createElement("p", { className: "rp-player-text", textContent: text }),
    );
    article.append(turnHead, playerBox);
    return article;
  }

  function renderScene(session: SessionView): void {
    const background = art.background(session.location?.background);
    const candidates: BackdropSource[] = [];
    if (background) candidates.push({ url: background, blurred: false });
    if (isSafeCoverUrl(session.world.cover)) candidates.push({ url: session.world.cover!, blurred: true });
    void backdrop.show(candidates);
  }

  function portraitUrls(page: ScenePage): string[] {
    return [page.portrait, ...page.portraitFallbacks].map((id) => art.portrait(id)).filter((url): url is string => url !== null);
  }

  function clearFigure(): void {
    if (figurePageKey === null) return;
    figurePageKey = null;
    figureReplyKey = null;
    figure.clear();
  }

  function renderFigure(pages: readonly ScenePage[]): void {
    if (!opened) return;
    const page = reader.page;
    const candidates = page ? portraitUrls(page) : [];
    const firstUrls = pages.map((item) => portraitUrls(item)[0] ?? null);
    const replyKey = JSON.stringify([page?.turnId, page?.kind === "player", [...new Set(firstUrls)]]);
    const pageKey = JSON.stringify([replyKey, reader.index, page?.portraitSpeaker, page?.kind, candidates]);
    if (pageKey === figurePageKey) return;
    const preload = replyKey !== figureReplyKey
      ? firstUrls.slice(reader.index + 1).filter((url): url is string => url !== null)
      : undefined;
    figureReplyKey = replyKey;
    figurePageKey = pageKey;
    const shown = figure.show(candidates, {
      speaker: page?.portraitSpeaker ?? null,
      hideOnSpeakerChange: page?.kind === "speech",
      preload,
    });
    void shown.then(() => {
      if (opened && !disposed) fitStory();
    });
  }

  function renderPage(snapshot: RoleplaySnapshot, session: SessionView, layoutKey: string): void {
    const page = reader.page;
    pageCounter.textContent = reader.count > 1 ? `${reader.index + 1} / ${reader.count}` : "";
    previousButton.hidden = reader.atStart;
    skipButton.hidden = reader.atEnd;
    nextButton.hidden = reader.atEnd;
    const key = page ? JSON.stringify([session.id, page.turnId, page.seq, reader.index, page.blocks]) : "";
    if (key === shownPageKey) return;
    shownPageKey = key;
    const relaidOut =
      page !== null && shownPage?.turnId === page.turnId && shownPage.seq === page.seq && shownPage.layoutKey !== layoutKey;
    shownPage = page && { turnId: page.turnId, seq: page.seq, layoutKey };
    dialogue.dataset.kind = page?.kind ?? "empty";
    nameplate.hidden = !page?.speaker;
    nameplate.replaceChildren();
    pageText.replaceChildren(...(page ? renderBlocks(page.blocks) : []));
    pageText.scrollTop = 0;
    if (!page) return;
    if (page.speaker) {
      nameplate.append(createElement("span", { textContent: page.speaker }));
      const segment = session.turns.at(-1)?.segments.find((item) => item.seq === page.seq);
      if (page.kind === "speech" && segment?.hasVoice) {
        const voiceTag = createElement("span", { className: "rp-voice-tag", title: "음성 대사" });
        voiceTag.append(createIcon("voice"));
        nameplate.append(voiceTag);
      }
    }
    const fresh =
      !relaidOut &&
      !switchingView &&
      page.kind === "speech" &&
      page.seq !== null &&
      (session.turns.at(-1)?.playerText ?? null) !== null &&
      snapshot.freshSegmentKeys.has(segmentKey(page.turnId, page.seq));
    typewriter.bind(key, pageText, fresh, () => render(controller.getSnapshot()));
  }

  function syncPageVoice(session: SessionView): void {
    if (!opened) return;
    const page = reader.page;
    if (!page || page.kind === "player" || page.seq === null) {
      if (activeVoiceKey !== null) stopVoice();
      return;
    }
    const turnKey = `${session.id}:${page.turnId}`;
    if (!playableTurns.has(turnKey)) return;
    const targetKey = `${turnKey}:${page.seq}`;
    if (switchingView) closedVoiceKey = targetKey;
    if (targetKey === activeVoiceKey || targetKey === closedVoiceKey) return;
    closedVoiceKey = null;
    if (activeVoiceKey !== null) options.onInterrupt?.();
    activeVoiceKey = targetKey;
    const turn = session.turns.find((item) => item.id === page.turnId);
    const segment = turn?.segments.find((item) => item.seq === page.seq);
    if (turn && segment && options.onSegment) {
      void Promise.resolve(options.onSegment(session, turn, segment)).catch(() => undefined);
    }
  }

  function renderLog(
    snapshot: RoleplaySnapshot,
    session: SessionView,
    pendingText: string | null,
    statKinds: ReadonlyMap<string, Stat["kind"]>,
  ): void {
    const shouldStickBottom = isNearBottom();
    const nodes: HTMLElement[] = session.turns.map((turn, index) =>
      renderTurn(
        turn,
        snapshot,
        turn.playerText === null ? "시작" : `${index}턴`,
        session.turns.length > 1 || session.state !== "idle",
        index === session.turns.length - 1 && turn.playerText !== null && session.state === "idle",
        statKinds,
      ),
    );
    if (pendingText !== null) {
      nodes.push(renderPendingTurn(`${session.turns.length}턴`, session.playerName, pendingText));
    }
    feed.replaceChildren(...nodes);
    if (shouldStickBottom && session.turns.length > lastRenderedTurnCount) feed.scrollTop = feed.scrollHeight;
    lastRenderedTurnCount = session.turns.length;
  }

  function renderStory(snapshot: RoleplaySnapshot): void {
    const session = snapshot.session;
    if (!session) return;
    talk.dataset.textSize = String(getTextSize());

    if (lastSessionId !== session.id) {
      lastSessionId = session.id;
      typewriter.reset();
      reader.reset();
      backdrop.clear();
      clearFigure();
      shownPageKey = null;
      shownPage = null;
      lastRenderedTurnCount = 0;
      openSheet = null;
      detailStatsOpen = false;
      openTurnMenuId = null;
      confirmingRewindTurnId = null;
      composeOpen = false;
      lastChoiceTurnKey = "";
      activeVoiceKey = null;
      closedVoiceKey = null;
    }

    readingButton.hidden = !session.panels;
    const location = session.location?.name;
    storyTitle.textContent = session.world.name;
    storyMeta.textContent = [formatTurnCount(session.turns.length - 1), ...(location ? [location] : [])].join(" · ");
    statsPlayerBadge.textContent = session.playerName;

    const summary = summarizeStats(session.stats);
    hud.hidden = summary.length === 0;
    hud.replaceChildren(
      ...summary.map((item) => {
        const pill = createElement("span", { className: "rp-summary-pill" });
        pill.append(
          createElement("span", { className: "rp-summary-label", textContent: item.label }),
          createElement("strong", { className: "rp-summary-val", textContent: item.value }),
        );
        return pill;
      }),
    );
    renderStatusPanel(statsBody, session.stats, {
      open: detailStatsOpen,
      onToggle: (open) => {
        detailStatsOpen = open;
      },
    });

    const rawPending = snapshot.pendingActionText ?? (session.state !== "idle" ? session.pendingText ?? null : null);
    const lastTurn = session.turns.at(-1);
    const alreadyShownInTurns =
      rawPending !== null &&
      lastTurn !== undefined &&
      lastTurn.segments.length === 0 &&
      lastTurn.playerText === rawPending;
    const pendingText = rawPending && !alreadyShownInTurns ? rawPending : null;
    const statKinds = new Map<string, Stat["kind"]>(session.stats.map((stat) => [stat.id, stat.kind]));

    const layout = pageLayout();
    lastLayoutKey = layout.key;
    const pages = buildScenePages(session, pendingText, layout.split);
    const unread = lastTurn?.segments.some((segment) => snapshot.freshSegmentKeys.has(segmentKey(lastTurn.id, segment.seq))) ?? false;
    if (lastTurn && unread) playableTurns.add(`${session.id}:${lastTurn.id}`);
    reader.sync(session, pages, unread);
    renderScene(session);
    renderFigure(pages);
    renderPage(snapshot, session, layout.key);
    syncPageVoice(session);
    syncSheets();
    if (openSheet === "log") renderLog(snapshot, session, pendingText, statKinds);

    const waiting =
      (session.state === "waiting" && !session.overdue) || (snapshot.sending && snapshot.pendingActionText !== null);
    waitingBox.hidden = !waiting;

    const failed = session.state === "failed" || (session.state === "waiting" && Boolean(session.overdue));
    failBox.hidden = !failed;
    failText.textContent = !failed
      ? ""
      : session.overdue
        ? "답이 늦어지고 있어요. 더 기다리거나 다시 시도해 주세요."
        : session.problem || "답을 받지 못했어요. 다시 시도해 주세요.";
    retryButton.disabled = snapshot.sending;

    const typing = shownPageKey !== null && typewriter.isAnimating(shownPageKey);
    const settled = reader.atEnd && pendingText === null && !typing;
    changesRow.replaceChildren(...(settled && lastTurn ? changePills(lastTurn, statKinds) : []));
    changesRow.hidden = !settled || !lastTurn?.changes.length;

    storyError.hidden = !snapshot.error;
    storyError.textContent = snapshot.error ?? "";

    const choiceTurnKey = `${session.id}:${lastTurn?.id ?? -1}:${session.choices.length}:${session.state}`;
    if (choiceTurnKey !== lastChoiceTurnKey) {
      lastChoiceTurnKey = choiceTurnKey;
      composeOpen = false;
      choicesBar.scrollTop = 0;
    }
    const choicesScrolledTo = choicesBar.scrollTop;

    const busy = snapshot.sending || session.state === "waiting" || snapshot.rewindingTurnId !== null;
    const activeElement = document.activeElement;
    if (opened && busy && activeElement === actionInput) {
      restoreActionFocus = true;
      storyScreen.focus({ preventScroll: true });
    } else if (activeElement !== storyScreen && activeElement !== document.body && activeElement !== actionInput) {
      restoreActionFocus = false;
    }
    const focusAction = opened && !busy && restoreActionFocus &&
      !(typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches);
    if (!busy) restoreActionFocus = false;
    if (focusAction) composeOpen = true;

    const hasChoices = session.choices.length > 0;
    const composeExpanded = !hasChoices || composeOpen || snapshot.draft.trim().length > 0;
    talk.dataset.compose = composeExpanded ? "open" : "collapsed";
    talk.dataset.hasChoices = String(hasChoices);

    if (settled && session.choices.length > 0 && session.state === "idle") {
      choicesBar.hidden = false;
      choicesBar.replaceChildren(
        ...session.choices.map((choice) => {
          const btn = createElement("button", {
            type: "button",
            className: "rp-choice-btn",
            textContent: choice,
            disabled: busy,
          });
          btn.addEventListener("click", () => {
            void controller.sendAction(choice, false);
          });
          return btn;
        }),
      );
    } else {
      choicesBar.hidden = true;
      choicesBar.replaceChildren();
    }
    fitStory(choicesScrolledTo);

    if (actionInput.value !== snapshot.draft) {
      actionInput.value = snapshot.draft;
    }
    actionInput.disabled = busy;
    if (focusAction) actionInput.focus({ preventScroll: true });
    sendButton.disabled = busy;
    sendButton.textContent = busy && !session.overdue ? "전송 중…" : "보내기";
  }

  function render(snapshot: RoleplaySnapshot): void {
    const session = snapshot.screen === "story" ? snapshot.session : null;
    const panels = storyView === "reading" ? session?.panels : undefined;
    const nextScreen = panels ? "reading" : snapshot.screen;
    const screenChanged = shownScreen !== nextScreen;
    if (screenChanged) restoreActionFocus = false;
    shownScreen = nextScreen;
    root.dataset.screen = snapshot.screen;
    lobbyScreen.hidden = nextScreen !== "lobby";
    startScreen.element.hidden = nextScreen !== "start";
    storyScreen.hidden = nextScreen !== "story";

    if (nextScreen !== "story" || !session) clearFigure();
    if (session && panels) {
      const view = readingView();
      if (view.element.hidden) view.enter(switchingView);
      view.render(snapshot, session, panels);
    } else {
      reading?.leave();
      if (snapshot.screen === "lobby") renderLobby(snapshot);
      else if (snapshot.screen === "start") startScreen.render(snapshot);
      else renderStory(snapshot);
    }
    syncMusic(snapshot);
    setImmersive(session !== null);
    if (opened && screenChanged) {
      const screens: Record<string, HTMLElement | undefined> = { lobby: lobbyScreen, start: startScreen.element, reading: reading?.element };
      (screens[nextScreen] ?? storyScreen).focus({ preventScroll: true });
    }
  }

  function syncMusic(snapshot: RoleplaySnapshot): void {
    const session = snapshot.screen === "story" ? snapshot.session : null;
    const track = session ? (art.track?.(session.location?.background, session.world.id) ?? null) : null;
    music?.update(track, opened && !disposed && session !== null);
  }

  function setImmersive(next: boolean): void {
    if (immersive === next) return;
    immersive = next;
    options.onImmersiveChange?.(next);
  }

  let resizeObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver === "function") {
    resizeObserver = new ResizeObserver(() => {
      if (storyScreen.hidden) return;
      if (pageLayout().key !== lastLayoutKey) {
        render(controller.getSnapshot());
      } else {
        fitStory();
      }
    });
    resizeObserver.observe(root);
  }
  const onVisualViewportResize = () => fitStory();
  const renderStoryAgain = () => {
    if (!disposed && !storyScreen.hidden) render(controller.getSnapshot());
  };
  void document.fonts?.ready.then(() => {
    ruler.forget();
    renderStoryAgain();
  });
  const visualViewport = typeof window !== "undefined" ? window.visualViewport : null;
  visualViewport?.addEventListener("resize", onVisualViewportResize);

  render(controller.getSnapshot());

  return {
    element: root,
    open(): void {
      opened = true;
      textSizeControl.connect(renderStoryAgain);
      musicControl?.connect();
      reading?.open();
      controller.open();
      syncMusic(controller.getSnapshot());
    },
    close(): void {
      if (opened) closedVoiceKey = activeVoiceKey;
      opened = false;
      textSizeControl.disconnect();
      musicControl?.disconnect();
      reading?.close();
      restoreActionFocus = false;
      clearFigure();
      typewriter.revealAll();
      controller.close();
      syncMusic(controller.getSnapshot());
    },
    dispose(): void {
      opened = false;
      disposed = true;
      textSizeControl.disconnect();
      musicControl?.disconnect();
      music?.dispose();
      clearFigure();
      resizeObserver?.disconnect();
      visualViewport?.removeEventListener("resize", onVisualViewportResize);
      typewriter.dispose();
      controller.dispose();
      reading?.dispose();
      backdrop.clear();
      setImmersive(false);
    },
  };
}
