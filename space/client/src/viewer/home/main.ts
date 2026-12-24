import { createSoundReactor } from "../audio";
import { bindSoundUnlock } from "../audio/unlock";
import { DEFAULT_HOME_SCENE, HOME_SCENES } from "../home-scenes.mjs";
import { CueDirector } from "../cue/director";
import type { Cue } from "../cue/schema";
import { shownLine } from "../desktop/speech-bubble";
import { registerHomeApps } from "./app-registry";
import { Autonomy } from "./autonomy";
import { CharacterStage } from "./character-stage";
import { ChatWindow } from "./chat-window";
import { REST_CLIP } from "./clip-choice";
import { dockChat, dockWidth } from "./chat-dock";
import { createBackTrap } from "./chat-history";
import { startClock } from "./clock";
import { ConnectionWatch } from "./connection";
import { Dialogue } from "./dialogue";
import { mountFullscreenControl } from "./fullscreen";
import { GazeWatch } from "./gaze-watch";
import { HomeLines, VOICE_FOLDER } from "./home-lines";
import lineList from "./home-lines.json";
import { HomeVoice } from "./home-voice";
import { createHttpTransport } from "./http-transport";
import { LineBook } from "./line-book";
import { HomeMenu, type MenuItem } from "./menu";
import { followMotion } from "./motion-clips";
import type { NoticeKind } from "./notice-log";
import { NoticeWindow } from "./notice-window";
import { bindPageLifecycle } from "./page-lifecycle";
import { watchPhoneScreen } from "./phone-screen";
import { ReactionState } from "./reactions";
import { mountReplyBanner } from "./reply-banner";
import type { RoomTransport } from "./room-transport";
import { HOME_SCENE_KEY, requestedScene, SceneChoice, type SceneSource } from "./scene-choice";
import { SettingsWindow } from "./settings-window";
import { Situations } from "./situations";
import { StatusPanel } from "./status-panel";
import { createSteadySchedule } from "./steady-timer";
import { readStored, writeStored } from "./storage";
import { TimedSound } from "./timed-sound";
import { TodoWindow } from "./todo-window";
import { watchTouches } from "./touch-input";
import { TouchResponder } from "./touch-responder";
import { UsageFeed } from "./usage-feed";
import { autoUsage } from "./usage-week";
import { UsageWindow } from "./usage-window";
import { WindowDesk } from "./window-desk";
import { windowCues } from "./window-cues";
import { clearPlacement, type ScreenRect } from "./window-placement";
import "./home.css";
import "./window-motion.css";

const CHARACTER_NAME = "뮤즈";
const THINKING_SECONDS = 60;
const GREETING_KEY = "muse.home.greeting";
const GREETING_DELAY_MS = 700;
const TYPING_REST_MS = 15_000;
const STIRRING_EVENTS = ["pointerdown", "wheel", "keydown", "input"] as const;

const MENU: MenuItem[] = [
  { id: "chat", title: "대화", icon: "chat" },
  { id: "todo", title: "할 일", icon: "todo" },
  { id: "notice", title: "알림", icon: "notice" },
  { id: "settings", title: "설정", icon: "settings" },
];

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const shownRects = (selector: string): ScreenRect[] =>
  [...document.querySelectorAll(selector)]
    .map((element) => element.getBoundingClientRect())
    .filter(({ width, height }) => width > 0 && height > 0);

function watchCursor(gaze: GazeWatch): void {
  window.addEventListener("pointermove", ({ pointerType, clientX }) => {
    if (pointerType !== "touch") gaze.moved(clientX / window.innerWidth);
  });
  document.documentElement.addEventListener("pointerleave", ({ pointerType }) => {
    if (pointerType !== "touch") gaze.left();
  });
}

function whenVisible(callback: () => void): void {
  if (!document.hidden) return callback();
  document.addEventListener("visibilitychange", callback, { once: true });
}

function watchUser(onStir: () => void): void {
  for (const type of STIRRING_EVENTS) window.addEventListener(type, onStir, { capture: true, passive: true });
  let pointerSpot = "";
  window.addEventListener("pointermove", ({ screenX, screenY }) => {
    const spot = `${screenX},${screenY}`;
    if (spot !== pointerSpot && pointerSpot !== "") onStir();
    pointerSpot = spot;
  });
}

export interface HomeRoomHandle {
  dispose(): void;
}

export async function bootHomeRoom(transport: RoomTransport = createHttpTransport()): Promise<HomeRoomHandle> {
  const query = new URLSearchParams(location.search);
  query.delete("model");
  const { cueUrl, runPlace, audio, homeSleepMinutes, modelUrl } = await transport.loadConfig(query);
  startClock(byId<HTMLTimeElement>("clock"));

  let desk: WindowDesk;
  const stage = new CharacterStage(byId("stage"), {
    onStatus: (status) => {
      byId("clip-pending").hidden = status.kind !== "missing";
      settings.showStage(status);
    },
    onFacePressed: () => {
      if (touchOn) responder.tap("face");
    },
    onWishEnded: (id) => reactions.clipEnded(id),
    onReset: () => {
      resetTouches();
      responder.reset();
      reactions.dropActs();
    },
    onLayout: () => desk?.rearrange(),
    faceObstacles: () => shownRects("#status-panel, #menu button"),
    frame: transport.framePicture,
    onSceneryPressed: (appId) => {
      if (desk.has(appId)) desk.open(appId);
    },
  });
  const reactions = new ReactionState({
    sleepAfterMs: homeSleepMinutes * 60_000,
    onChange: (wish) => {
      stage.react(wish);
      dialogue.showClip(wish.clip);
    },
    isGesturing: () => stage.gesturing,
    onActStarted: ({ id, line }) => {
      const voice = line && lines.say(line);
      if (!voice) return;
      reactions.lineStarted(id);
      void voice.then(() => reactions.lineEnded(id));
    },
  });
  const responder = new TouchResponder(reactions, (clip) => stage.resolve(clip));
  const situations = new Situations({
    greet: (request, waitMs) => reactions.greet(request, waitMs),
    recall: () => readStored(GREETING_KEY),
    remember: (memory) => writeStored(GREETING_KEY, memory),
  });
  let touchOn = true;
  let lastTypedAt = -Infinity;

  const sound = createSoundReactor(
    audio,
    { setLipSync: () => {}, setBeat: () => {}, setVoiceActive: () => {} },
    transport.loadAudio,
  );
  bindSoundUnlock(byId<HTMLButtonElement>("sound-unlock"), sound);

  const menu = new HomeMenu(byId("menu"), MENU, (id) => {
    desk.toggle(id);
    if (id === "chat" && desk.isOpen(id)) situations.chatOpened();
  });
  const editUsage = () => {
    desk.open("settings");
    settings.focusUsage();
  };
  const labels = transport.labels;
  const status = new StatusPanel(byId("status-panel"), CHARACTER_NAME, editUsage, () => desk.open("usage", { fromAnchor: true }), labels?.connection);
  const usageFeed = new UsageFeed(transport.createAppData(cueUrl, "usage"), (state) => {
    const auto = autoUsage(state, usageFeed.now());
    status.showAutoUsage(auto, usageFeed.now());
    settings.showAutoUsage(auto !== null);
    usageWindow.show(state);
  });
  const usageWindow = new UsageWindow({
    now: () => usageFeed.now(),
    refresh: () => usageFeed.refresh(),
    editManual: editUsage,
  });
  const inbox = transport.createInbox(cueUrl);
  const chat = new ChatWindow((text) => inbox.send(text), CHARACTER_NAME, {
    isOpen: () => desk.isOpen("chat"),
    onUnseen: (count) => menu.showCount("chat", count),
    onTyping: () => reactions.typed(),
    onBack: () => desk.close("chat"),
    sendFailed: labels?.sendFailed,
  });
  let fullScreenWindow: "chat" | "usage" | null = null;
  const coverRoom = () => {
    const covered = isPhone() && fullScreenWindow !== null;
    byId("hud").inert = covered;
    byId("stage").inert = covered;
  };
  const isPhone = watchPhoneScreen(() => {
    desk.rearrange();
    coverRoom();
    backTrap.sync();
  });
  const backTrap = createBackTrap(history, () => isPhone() && fullScreenWindow !== null, () => desk.close(fullScreenWindow ?? "chat"));
  window.addEventListener("popstate", () => backTrap.popped());
  const notices = new NoticeWindow(
    () => desk.isOpen("notice"),
    (count) => menu.showCount("notice", count),
  );
  const dialogue = new Dialogue(byId("dialogue"), CHARACTER_NAME, {
    send: (text) => chat.deliver(text),
    onTyping: () => reactions.typed(),
    openHistory: () => desk.open("chat"),
    sendFailed: labels && { short: labels.sendFailedShort, full: labels.sendFailed },
  });
  const timedSound = new TimedSound(sound, (audioUrl, seconds, startedAt) => dialogue.voiceTimed(audioUrl, seconds, startedAt));
  const lines = new HomeLines(
    new LineBook(lineList),
    dialogue,
    timedSound,
    new URL(VOICE_FOLDER, location.href).href,
    (folderUrl) => transport.loadHomeVoiceIndex(folderUrl),
  );
  const autonomy = new Autonomy({
    isFree: () => reactions.calm && !document.hidden && !dialogue.speaking && Date.now() - lastTypedAt > TYPING_REST_MS,
    canShow: (clip) => ![null, REST_CLIP].includes(stage.resolve(clip)),
    restClips: () => stage.restClips,
    move: (clip, times) => reactions.moveAlone({ clip, times }),
  });
  let catalog = new Map<string, SceneSource>();
  let activeScene = requestedScene(query, readStored(HOME_SCENE_KEY));
  let rememberChoice = false;
  let catalogTurn = 0;
  let noticeTimer: number | undefined;
  const sceneNotice = byId("scene-notice");
  const choice = new SceneChoice({
    show: (id, source, signal) => stage.load(id, source, signal),
    unavailable: (id) => catalog.delete(id),
    selected: (id, unavailable) => {
      activeScene = id;
      settings.showScenes(id, catalog);
      window.clearTimeout(noticeTimer);
      sceneNotice.textContent = "";
      if (unavailable !== undefined) {
        const name = HOME_SCENES.find((scene) => scene.id === unavailable)?.name;
        sceneNotice.textContent = `${name ? `‘${name}’ 장면은 준비 중입니다.` : "요청한 장면을 찾을 수 없습니다."} 가까이 장면을 엽니다.`;
        noticeTimer = window.setTimeout(() => (sceneNotice.textContent = ""), 4000);
      }
      if ((rememberChoice && unavailable === undefined) || (unavailable !== undefined && new URL(location.href).searchParams.has("scene"))) {
        const url = new URL(location.href);
        url.searchParams.set("scene", id);
        history.replaceState(history.state, "", url);
      }
      if (rememberChoice && unavailable === undefined) {
        try {
          writeStored(HOME_SCENE_KEY, id);
        } catch {
        }
      }
      rememberChoice = false;
    },
  });
  const reloadScenes = async () => {
    const turn = ++catalogTurn;
    choice.cancel();
    rememberChoice = false;
    const next = await transport.loadSceneCatalog();
    if (turn !== catalogTurn) return;
    catalog = new Map(next);
    settings.showScenes(activeScene, catalog);
    await choice.choose(activeScene, catalog);
  };
  const settings = new SettingsWindow({
    modelUrl,
    cueUrl,
    runPlace,
    onVoice: ({ on, volume }) => {
      sound.setVolume(on ? volume : 0);
      byId("sound-prompt").hidden = !on;
    },
    onReactions: ({ touch, lineVoice, autonomy: level }) => {
      touchOn = touch;
      lines.setVoice(lineVoice);
      autonomy.setLevel(level);
    },
    onUsage: (usage) => {
      status.showUsage(usage);
      usageWindow.showManual(usage);
    },
    chooseScene: (id) => {
      if (!catalog.has(id)) return;
      catalogTurn++;
      rememberChoice = true;
      void choice.choose(id, catalog);
    },
    reloadClips: () => {
      void reloadScenes();
      void lines.findVoices();
    },
  });
  desk = new WindowDesk(
    byId("desk"),
    [
      {
        id: "chat",
        title: "뮤즈와 대화",
        content: chat.element,
        firstSpot: { x: 1, y: 0.42 },
        onOpen: () => chat.markSeen(),
        fillsScreen: isPhone,
        dock: (size) =>
          dockChat(
            size,
            dockWidth(parseFloat(getComputedStyle(document.documentElement).fontSize)),
            stage.museZones()?.face ?? shownRects("#face")[0],
            shownRects("#menu button"),
          ),
      },
      { id: "todo", title: "할 일", content: new TodoWindow(
        (count) => menu.showCount("todo", count),
        () => situations.todoDone(),
      ).element, firstSpot: { x: 0.12, y: 0.48 } },
      { id: "notice", title: "알림", content: notices.element, firstSpot: { x: 0.15, y: 0.58 }, onOpen: () => notices.markSeen() },
      { id: "settings", title: "설정", content: settings.element, firstSpot: { x: 0.94, y: 0.44 } },
      {
        id: "usage",
        title: "사용량",
        content: usageWindow.element,
        firstSpot: { x: 0.97, y: 0.5 },
        fillsScreen: isPhone,
        onOpen: () => {
          usageWindow.opened();
          void usageFeed.load();
        },
      },
    ],
    (openIds) => {
      menu.showOpen(openIds);
      fullScreenWindow = openIds.has("chat") ? "chat" : openIds.has("usage") ? "usage" : null;
      coverRoom();
      backTrap.sync();
    },
    {
      anchorFor: (id) => (id === "usage" ? status.usageButton : menu.buttonFor(id)),
      arrange: (preferred, deskSize, others) =>
        clearPlacement(preferred, deskSize, stage.museZones(), {
          menu: shownRects("#menu button"),
          around: [...shownRects("#status-panel, #clock"), ...others],
        }),
    },
  );
  chat.reportUnseen();
  notices.reportUnseen();
  void usageFeed.load();
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) void usageFeed.load();
  });

  const notify = (kind: NoticeKind, text: string) =>
    notices.add({ key: `${kind}:${crypto.randomUUID()}`, kind, text, at: Date.now() });
  const reportAppError = (id: string, error: unknown) => {
    console.warn(`home app ${id}`, error);
    notify("app", `${id} 앱을 실행하지 못했습니다.`);
  };
  const appCounts = new Map<string, number>();
  const apps = transport.registerDynamicApps === false
    ? new Map<string, Promise<boolean>>()
    : registerHomeApps(
      (id) => ({
        data: transport.createAppData(cueUrl, id),
        isOpen: () => desk.isOpen(id),
        notify: (text) => notify("app", text),
        sendToMuse: (text) => chat.deliver(text),
        showCount: (count) => {
          appCounts.set(id, count);
          menu.showCount(id, count);
        },
      }),
      (app) => {
        const { id, title, icon, menuOrder, firstSpot, content } = app;
        menu.register({ id, title, icon, order: menuOrder });
        menu.showCount(id, appCounts.get(id) ?? 0);
        desk.register({
          id, title, firstSpot, content,
          onOpen: () => {
            void Promise.resolve().then(() => app.onOpen()).catch((error) => reportAppError(id, error));
          },
        });
      },
      reportAppError,
    );
  if (transport.disabledApps) {
    transport.disabledApps.forEach((item, index) => {
      menu.register({ id: item.id, title: item.title, icon: item.icon, order: 100 + index, disabled: true, note: item.note ?? "준비 중" });
    });
  }
  const fullscreenControl = transport.showFullscreenButton
    ? mountFullscreenControl(byId("hud"), (message) => {
      window.clearTimeout(noticeTimer);
      sceneNotice.textContent = message;
      noticeTimer = window.setTimeout(() => (sceneNotice.textContent = ""), 4000);
    })
    : null;
  const replyBanner = inbox.onReplyNotice ? mountReplyBanner(byId("notes")) : null;
  const stopReplyNotice = inbox.onReplyNotice?.((notice) => {
    if (notice.kind === "clear") {
      replyBanner?.clear();
      chat.clearRetry();
      return;
    }
    const retryAction = notice.retryText && inbox.retry
      ? () => {
        const text = notice.retryText!;
        void inbox.retry!(text, notice.turnId);
      }
      : undefined;
    replyBanner?.show(notice, retryAction);
    if (retryAction) chat.showRetry(notice.message, retryAction);
  });
  const openFromCue = windowCues(apps, (id) => desk.open(id), reportAppError);
  const steadySchedule = createSteadySchedule();
  const voiceDesk = transport.createVoiceDesk(cueUrl);
  const voice = new HomeVoice(timedSound, voiceDesk, {
    onSpeaking: (speaking) => reactions.setSpeaking(speaking),
    onFailed: (error) =>
      notify("voice", `목소리를 재생하지 못했습니다. ${error instanceof Error ? error.message : String(error)}`),
  });
  voice.keepTurn(steadySchedule);
  bindPageLifecycle(window, {
    leaveVoice: () => voiceDesk.leave(),
    claimVoice: () => voice.claimTurn(),
    disposeStage: () => {
      catalogTurn++;
      choice.cancel();
      stage.dispose();
    },
    resumeStage: () => stage.resume(),
  });
  const director = new CueDirector(
    {
      setExpression: (name) => reactions.express(name),
      overrides: { setCue: () => {}, releaseCue: () => {} },
      motions: {
        play: (name) => followMotion(reactions, name),
        stop: (name) => {
          if (!name) reactions.cancelMotion();
        },
      },
    },
    voice,
  );

  const hear = (cue: Cue, ageSeconds: number, isSnapshot: boolean) => {
    openFromCue(cue, isSnapshot);
    const saidAt = Date.now() - ageSeconds * 1000;
    reactions.answered(saidAt);
    const text = shownLine(cue);
    if (text || cue.audio || cue.holdSec === null) lines.giveWay();
    reactions.together(() => dialogue.hear(cue, ageSeconds, director.apply(cue, ageSeconds)));
    if (!text || cue.holdSec === null) return;
    const line = { key: `muse:${cue.id}:${text}`, text, at: saidAt };
    reactions.stir();
    chat.add({ ...line, role: "muse" });
    notices.add({ ...line, kind: "line" });
  };

  const connection = new ConnectionWatch((state, previous) => {
    status.showConnection(state);
    dialogue.showConnection(state);
    if (state === "offline") notify("offline", labels?.lost ?? "아바타 서버와 연결이 끊겼습니다.");
    else if (previous === "offline") notify("online", labels?.restored ?? "아바타 서버에 다시 연결됐습니다.");
  });
  const stopCues = transport.createCueSource(cueUrl).start(hear, (reached) => connection.contact(reached), steadySchedule);

  const stopReceipts = inbox.watchReceipts(chat, (readAt) => {
    const secondsLeft = THINKING_SECONDS - (Date.now() - readAt) / 1000;
    if (secondsLeft <= 0 || chat.lastReplyAt() >= readAt) return;
    reactions.think(readAt, secondsLeft);
  });

  watchUser(() => situations.userStirred(reactions.stir()));
  watchCursor(
    new GazeWatch({
      onLook: (side) => reactions.look(side),
      onReturn: (awayMs) => situations.cursorReturned(awayMs),
    }),
  );
  window.addEventListener("input", () => (lastTypedAt = Date.now()), { capture: true, passive: true });
  const resetTouches = watchTouches(byId("stage"), () => stage.still, {
    isOn: () => touchOn,
    spotAt: (x, y) => stage.touchSpotAt(x, y),
    onTap: (spot) => responder.tap(spot),
    onHold: (spot) => responder.hold(spot),
    onRub: () => responder.rub(),
    onRubEnd: () => responder.rubEnded(),
  });

  settings.showStage({ kind: "loading" });
  settings.showScenes(DEFAULT_HOME_SCENE.id, catalog);
  await Promise.all([
    reloadScenes(),
    lines.findVoices(),
    inbox.loadHistory?.().then((history) => {
      if (history.length > 0) chat.replaceLines(history);
    }).catch(() => {}),
    transport.prepareRoom?.().catch(() => {}),
  ]);
  window.setTimeout(() => whenVisible(() => situations.opened()), GREETING_DELAY_MS);
  return {
    dispose() {
      stopCues();
      stopReceipts();
      stopReplyNotice?.();
      replyBanner?.dispose();
      fullscreenControl?.dispose();
      voice.stopSpeech();
      voiceDesk.leave();
      choice.cancel();
      stage.dispose();
    },
  };
}

if (
  typeof document !== "undefined" &&
  document.getElementById("stage") &&
  !document.documentElement.hasAttribute("data-space-manual-boot")
) {
  void bootHomeRoom();
}
