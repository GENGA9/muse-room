// @ts-nocheck
import { createSoundReactor } from "../audio";
import { bindSoundUnlock } from "../audio/unlock";
import { DEFAULT_HOME_SCENE, HOME_SCENES } from "../home-scenes.mjs";
import { CueDirector } from "../cue/director";
import type { Cue } from "../cue/schema";
import { shownLine } from "../desktop/speech-bubble";
import { createRoleplayPanel } from "../roleplay";
import { roomCovered, topFullScreenWindow, type FullScreenWindow } from "./room-cover";
import { countRoomVisit } from "./room-visits";
import { registerHomeApps } from "./app-registry";
import { Autonomy } from "./autonomy";
import { CharacterStage, keepsWholeClips } from "./character-stage";
import type { ShownVideo } from "./clip-player";
import { ChatWindow } from "./chat-window";
import { REST_CLIP, TALK_CLIP, wishWhileTalking } from "./clip-choice";
import { dockChat, dockWidth, placeRoleplay } from "./chat-dock";
import type { Size } from "./cover-geometry";
import { createBackTrap } from "./chat-history";
import { startClock } from "./clock";
import { ConnectionWatch } from "./connection";
import { Dialogue } from "./dialogue";
import { maidBust, museBust, type BustSource } from "./drawing/bust";
import { DrawingPanel } from "./drawing/panel";
import emotionPlacement from "./emotion-placement.json";
import { EMOTION_FOLDER, EmotionSounds, fetchEmotionIndex, type EmotionPlacement } from "./emotion-sounds";
import { mountFullscreenControl } from "./fullscreen";
import { GazeWatch } from "./gaze-watch";
import { HomeLines, VOICE_FOLDER } from "./home-lines";
import dialogues from "./home-dialogues.json";
import lineList from "./home-lines.json";
import { HomeVoice } from "./home-voice";
import { LineBook } from "./line-book";
import { type MaidEntry, type MaidSource, withJosa } from "./maid-set";
import maidSilhouette from "./maid-silhouette.svg";
import { MaidWardrobe } from "./maid-wardrobe";
import { HomeMenu, type MenuItem } from "./menu";
import { followMotion } from "./motion-clips";
import type { NoticeKind } from "./notice-log";
import { NoticeWindow } from "./notice-window";
import { bindPageLifecycle } from "./page-lifecycle";
import { Presence, watchPresence } from "./presence";
import { watchPhoneScreen } from "./phone-screen";
import { ReactionState } from "./reactions";
import { mountReplyBanner } from "./reply-banner";
import { replyDots } from "./reply-activity";
import { connectReplyNotices, type SaveNoticeSource } from "./reply-notice";
import type { RoomScene, RoomTransport } from "./room-transport";
import { RoutineWindow } from "./routine-window";
import { HOME_SCENE_KEY, requestedScene, savedSceneName, SceneChoice, sceneFileAddress, type SceneSource } from "./scene-choice";
import { ScriptedClips, type ScriptSource } from "./scripted-clips";
import { SettingsWindow } from "./settings-window";
import { Situations } from "./situations";
import { describeGreetings, describeVitals, stageNotice } from "./stage-status";
import { StatusPanel } from "./status-panel";
import { createSteadySchedule } from "./steady-timer";
import { onStorageHydrated, readStored, writeStored } from "./storage";
import { onTextSizeChange } from "./text-size";
import { SpokenTimeline, TimedSound } from "./timed-sound";
import { TodoWindow } from "./todo-window";
import { watchTouches } from "./touch-input";
import { TouchResponder } from "./touch-responder";
import { UsageFeed } from "./usage-feed";
import { latestAutoUsage } from "./usage-reading";
import { autoUsage } from "./usage-week";
import { UsageWindow } from "./usage-window";
import { UsageChip } from "./usage-chip";
import { passingNotice } from "./passing-notice";
import { VideoTrial, type TrialResult, type TrialRoom } from "./video-trial";
import { TrialBar, TrialReport } from "./video-trial-panel";
import { readDevice } from "./video-trial-report";
import { SMALL_DEVICE_PATIENCE, Welcome, WELCOME_CLIP } from "./welcome";
import { WindowDesk } from "./window-desk";
import { windowCues } from "./window-cues";
import { clearPlacement, type ScreenRect } from "./window-placement";
import { DRAWING_GAME_TITLE } from "./drawing/title";
import "./home.css";
import "./window-motion.css";

const CHARACTER_NAME = "뮤즈";
const THINKING_SECONDS = 60;
const GREETING_DELAY_MS = 700;
const GREETING_WAIT_MS = 5000;
const SUBTITLE_LINGER_SECONDS = 1;
const TYPING_REST_MS = 15_000;
const GREETING_NOTICE_MS = 6000;
const STIRRING_EVENTS = ["pointerdown", "wheel", "keydown", "input"] as const;

const MENU: MenuItem[] = [
  { id: "chat", title: "대화", icon: "chat" },
  { id: "todo", title: "할 일", icon: "todo" },
  { id: "notice", title: "알림", icon: "notice" },
  { id: "settings", title: "설정", icon: "settings" },
];

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const shownRects = (selector: string): ScreenRect[] =>
  Array.from(document.querySelectorAll(selector))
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

function watchUser(onStir: () => void): void {
  for (const type of STIRRING_EVENTS) window.addEventListener(type, onStir, { capture: true, passive: true });
  let pointerSpot = "";
  window.addEventListener("pointermove", ({ screenX, screenY }) => {
    const spot = `${screenX},${screenY}`;
    if (spot !== pointerSpot && pointerSpot !== "") onStir();
    pointerSpot = spot;
  });
}

function drawingBust(transport: RoomTransport, wornMaid: () => MaidEntry | null): () => BustSource {
  const muse = museBust(transport.roleplay?.art);
  let maid: { entry: MaidEntry; bust: BustSource } | null = null;
  return () => {
    const entry = wornMaid();
    if (!entry || !transport.maids) return muse;
    if (maid?.entry !== entry) maid = { entry, bust: maidBust(entry, transport.maids) };
    return maid.bust;
  };
}

export interface HomeRoomHandle {
  dispose(): void;
}

export async function bootHomeRoom(transport: RoomTransport & SaveNoticeSource): Promise<HomeRoomHandle> {
  const query = new URLSearchParams(location.search);
  query.delete("model");
  const { cueUrl, runPlace, audio, homeSleepMinutes, modelUrl } = await transport.loadConfig(query);
  const disposeSettings = await transport.loadSettings?.();
  let activeScene = requestedScene(query, readStored(HOME_SCENE_KEY));
  startClock(byId<HTMLTimeElement>("clock"));
  let readingScenes = false;
  const createWardrobe = (source: MaidSource) =>
    new MaidWardrobe({
      source,
      changed: () => {
        if (!readingScenes) void choice.choose(activeScene, catalog);
      },
      report: (board) => queueMicrotask(() => settings.showMaids(board)),
    });
  const wardrobe = transport.maids ? createWardrobe(transport.maids) : null;

  let desk: WindowDesk;
  const visit = countRoomVisit();
  const presence = new Presence();
  const welcomeDue = presence.isAway();
  const smallDevice = keepsWholeClips();
  let roomIsCovered = false;
  let roomLent = false;
  const spokenTimeline = new SpokenTimeline((video) => stage.pictureTime(video as ShownVideo));
  const isExpected = (clip: string) => clip !== WELCOME_CLIP || (welcomeDue && !greeted) || welcome.awaited;
  const stage = new CharacterStage(byId("stage"), {
    onStatus: (status) => {
      const notice = stageNotice(status);
      byId("clip-pending").hidden = notice === null;
      byId("clip-pending").textContent = notice;
      settings.showStage(status);
    },
    onFacePressed: () => {
      if (touchOn) responder.tap("face");
    },
    onWishEnded: (id) => reactions.clipEnded(id),
    onReset: () => {
      emotions.stop();
      resetTouches();
      responder.reset();
      welcome.interrupt();
      scripted.videoLost();
      reactions.dropActs();
    },
    onLayout: () => desk?.rearrange(),
    faceObstacles: () => shownRects("#status-panel, #menu button"),
    frame: transport.framePicture,
    onSceneryPressed: (appId) => {
      if (desk.has(appId)) desk.open(appId);
    },
    canOpen: (appId) => desk?.has(appId) ?? false,
    mayPlay: (clip) => scripted.maySpeak(clip),
    onScene: (active) => {
      scripted.use(active && { clips: active.manifest.clips, address: active.fileAddress }, standbyScript());
      preloadVoices();
    },
    voiceTime: (video) => spokenTimeline.voiceAt(video),
    isExpected,
    onClipShown: ({ clip, part }, video) => {
      scripted.shown(clip, part, scripted.has(clip) ? spokenTimeline.show(video, !scripted.onVideo(clip)) : video);
      if (clip === WELCOME_CLIP) welcome.appeared();
      const { id: wishId } = reactions.current;
      emotions.shown({ scene: stage.sceneId, clip, part, wishId, origin: reactions.origin, speaks: scripted.has(clip) || wishId === voicedActId }, video);
    },
  }, wardrobe?.expected ? "" : activeScene);
  const reactions = new ReactionState({
    sleepAfterMs: homeSleepMinutes * 60_000,
    onChange: (wish) => {
      showWish();
      dialogue.showClip(wish.clip);
    },
    isGesturing: () => stage.gesturing,
    isScripted: (clip) => scripted.has(clip),
    onActStarted: ({ id, line, scripted: hasOwnLines }) => {
      const voice = !roomIsCovered && !hasOwnLines && line && lines.say(line);
      if (!voice) return;
      voicedActId = id;
      reactions.lineStarted(id);
      void voice.then(() => {
        reactions.lineEnded(id);
        showWish();
      });
    },
  });
  const responder = new TouchResponder(reactions, (clip) => stage.offers(clip));
  const situations = new Situations({
    greet: (request, waitMs) => reactions.greet(request, waitMs),
    welcome: () => {
      presence.owe();
      welcome.request();
    },
  });
  let touchOn = true;
  let voiceAudible = true;
  let lineVoiceOn = true;
  const spokenAloud = () => voiceAudible && lineVoiceOn;
  let lastTypedAt = -Infinity;
  let greeted = false;
  let voicedActId: number | null = null;
  let scriptVoiced = false;
  const speaksSeated = () => scriptVoiced && spokenAloud() && scripted.speechPending && !scripted.onVideo(WELCOME_CLIP);
  const awaitsReply = () => showingReplyProgress || sendingMessages > 0 || Date.now() - waitingForReplySince < THINKING_SECONDS * 1000;
  const showWish = () => {
    const { current } = reactions;
    const urgent = reactions.origin !== "self";
    const wish = wishWhileTalking(current, {
      voiced: lines.voicing || speaksSeated(),
      actId: voicedActId,
      talksBeforeActing: smallDevice && stage.resolve(TALK_CLIP) === TALK_CLIP,
    });
    if (wish !== current) stage.fetchAhead(current.clip, urgent);
    stage.speak(lines.voicing || reactions.speaking || speaksSeated());
    stage.react(wish, urgent);
  };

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
  let usageAnchor: HTMLButtonElement | null = null;
  const openUsage = (anchor: HTMLButtonElement | null = null) => {
    usageAnchor = anchor;
    desk.open("usage", { fromAnchor: true });
  };
  const usageChip = new UsageChip(openUsage);
  const status = new StatusPanel(
    byId("status-panel"), CHARACTER_NAME, editUsage, openUsage, labels?.connection,
    (glance) => usageChip.show(glance),
  );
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
  let sendingMessages = 0;
  let showingReplyProgress = false;
  let waitingForReplySince = 0;
  const chatActivity = replyDots();
  chatActivity.classList.add("menu-reply-progress");
  chatActivity.hidden = true;
  menu.buttonFor("chat")?.append(chatActivity);
  const replyAnnouncement = document.createElement("p");
  replyAnnouncement.className = "talk-announcer";
  replyAnnouncement.setAttribute("role", "status");
  document.body.append(replyAnnouncement);
  const chat = new ChatWindow(async (text, attachmentIds) => {
    const sentAt = Date.now();
    sendingMessages++;
    try {
      const receipt = await inbox.send(text, attachmentIds);
      if (transport.mode === "http" && chat.lastReplyAt() < sentAt) {
        waitingForReplySince = Math.max(waitingForReplySince, sentAt);
      }
      return receipt;
    } finally {
      sendingMessages--;
    }
  }, CHARACTER_NAME, {
    isOpen: () => desk.isOpen("chat"),
    onUnseen: (count) => menu.showCount("chat", count),
    onTyping: () => reactions.typed(),
    onBack: () => desk.close("chat"),
    sendFailed: labels?.sendFailed,
    attachments: inbox.attachments,
    replyTiming: inbox.replyTiming,
    onReplyActivity: (display) => {
      showingReplyProgress = display !== null;
      dialogue.showReplyProgress(display);
      chatActivity.hidden = !display;
      const label = display?.label ?? "";
      if (replyAnnouncement.textContent !== label) replyAnnouncement.textContent = label;
    },
  });
  let fullScreenWindow: FullScreenWindow | null = null;
  let roleplayOpen = false;
  let roleplayImmersive = false;
  const coverRoom = () => {
    const covered = roomLent || roomCovered({ phone: isPhone(), fullWindowOpen: fullScreenWindow !== null, roleplayOpen, roleplayImmersive });
    byId("hud").inert = covered;
    byId("stage").inert = covered;
    if (covered === roomIsCovered) return;
    roomIsCovered = covered;
    if (!covered) welcome.poke();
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
  const sitDown = (clip: string) => {
    scripted.speakSeated(clip, true);
    reactions.dropScripted();
    showWish();
  };
  const scripted = new ScriptedClips({
    voiceOn: spokenAloud,
    unlocked: () => sound.status().unlocked,
    prepare: async (url) => spokenTimeline.voiced(await sound.prepare(url)),
    subtitle: ({ sentence, url }, spoken) => {
      lines.giveWay();
      const holdSec = sentence.seconds + sentence.pause + SUBTITLE_LINGER_SECONDS;
      dialogue.hear({ text: sentence.ko, holdSec, audio: spoken ? url : null }, 0, spoken?.done ?? null);
      scriptVoiced = spoken !== null;
      showWish();
      if (!spoken) return;
      stage.noteVoice();
      dialogue.voiceTimed(url, sentence.seconds, performance.now() + spoken.startsInSeconds * 1000);
      void spoken.done.then(showWish);
    },
    stuck: (clip) => {
      if (!smallDevice || clip !== WELCOME_CLIP) sitDown(clip);
    },
  });
  const emotions = new EmotionSounds(
    emotionPlacement as EmotionPlacement,
    {
      voiceOn: () => spokenAloud() && !roomIsCovered,
      unlocked: () => sound.status().unlocked,
      speechBusy: () => reactions.speaking || lines.voicing || scripted.speechPending,
      preloadScene: () =>
        greeted && stage.videoStarted && !welcome.underway && !reactions.speaking && !lines.voicing && !scripted.speechPending
          ? stage.sceneId
          : null,
      prepare: (url) => sound.prepareEffect(url),
      loadIndex: (folderUrl) => transport.loadEmotionIndex?.(folderUrl) ?? fetchEmotionIndex(folderUrl),
    },
    new URL(EMOTION_FOLDER, location.href).href,
  );
  const welcomeSceneReady = () => stage.sceneId !== "";
  const previewBlock = (): string | null => {
    if (reactions.speaking || lines.voicing || scripted.speechPending || dialogue.speaking) return "말하는 중입니다.";
    if (awaitsReply()) return "답변을 기다리는 중입니다.";
    if (!greeted && welcomeDue) return "입장 인사를 기다리는 중입니다.";
    if (!welcomeSceneReady()) return "방을 준비하는 중입니다.";
    return null;
  };
  const welcome = new Welcome({
    hidden: () => document.hidden || roomIsCovered,
    busy: () => reactions.speaking,
    sceneReady: welcomeSceneReady,
    voiceOn: spokenAloud,
    unlocked: () => sound.status().unlocked,
    hasWelcomeClip: () => stage.videoStarted && scripted.has(WELCOME_CLIP),
    videoReady: () => stage.clipReady(WELCOME_CLIP),
    warmVideo: () => stage.warmClip(WELCOME_CLIP),
    loadVoices: () => scripted.loadVoices(WELCOME_CLIP),
    performing: () => scripted.speechPending || scripted.onVideo(WELCOME_CLIP),
    speechPending: () => scripted.speechPending,
    clipShown: () => scripted.onVideo(WELCOME_CLIP),
    playClip: (clip) => {
      lines.giveWay();
      reactions.greet({ clip }, GREETING_WAIT_MS);
    },
    speakSeated: (voiced) => scripted.speakSeated(WELCOME_CLIP, voiced),
    forgoVideo: () => stage.postponeClip(WELCOME_CLIP),
    silence: () => scripted.stop(),
    dropClip: () => reactions.dropScripted(),
    videoMsLeft: () => stage.msUntilReady(WELCOME_CLIP),
    videoComing: () => !smallDevice && stage.clipArriving(WELCOME_CLIP),
    videoLost: () => stage.clipLost(WELCOME_CLIP),
    videoShare: () => stage.clipShare(WELCOME_CLIP),
    awaitingReply: awaitsReply,
    announce: (message) => greetingNotice(message, welcome.awaited ? undefined : GREETING_NOTICE_MS),
    videoStarting: () => stage.clipStarting(WELCOME_CLIP),
    stillMs: () => stage.stillMs,
    sitDown: () => sitDown(WELCOME_CLIP),
    talking: () => smallDevice && lines.voicing,
    readyToTalk: () => stage.readyToTalk,
    greetedElsewhere: () => presence.greetedElsewhere(),
    settled: () => {
      if (scripted.hasVoices(WELCOME_CLIP)) presence.settle();
    },
    begin: () => {
      if (!scripted.speechPending) scripted.stop();
    },
    previewBlock: () => previewBlock(),
  }, smallDevice ? SMALL_DEVICE_PATIENCE : undefined);
  const preloadVoices = () => {
    if (!spokenAloud() || !sound.status().unlocked) return;
    for (const clip of scripted.scriptedClipNames.filter(isExpected)) void scripted.loadVoices(clip);
  };
  sound.watchLock((unlocked) => {
    if (!unlocked) return;
    preloadVoices();
    welcome.poke();
    emotions.preload();
  });
  const onVisibility = () => {
    if (document.hidden) {
      videoTrial.stop("interruption", "화면을 벗어났습니다.");
      return welcome.interrupt();
    }
    stage.resume();
    welcome.poke();
  };
  document.addEventListener("visibilitychange", onVisibility);
  const autonomy = new Autonomy({
    isFree: () => reactions.calm && !document.hidden && !roomIsCovered && !dialogue.speaking && Date.now() - lastTypedAt > TYPING_REST_MS,
    canShow: (clip) => ![null, REST_CLIP].includes(stage.offers(clip)),
    restClips: () => stage.restClips,
    move: (clip, times) => reactions.moveAlone({ clip, times }),
  });
  const roleplay = transport.roleplay;
  const scene: RoomScene = {
    play: (cue) => {
      welcome.reply();
      lines.giveWay();
      return director.apply({ ...cue, params: {}, glasses: null, text: null, display: null }, 0) ?? Promise.resolve();
    },
    rest: () => {
      director.apply({ id: "roleplay-rest", expression: "normal", motion: null, params: {}, glasses: null, audio: null, text: null, display: null, holdSec: null }, 0);
    },
  };
  const roleplayPanel = roleplay
    ? createRoleplayPanel({
        api: roleplay.api,
        ...(roleplay.art ? { art: roleplay.art } : {}),
        onImmersiveChange: (immersive) => {
          roleplayImmersive = immersive;
          desk.rearrange();
          coverRoom();
        },
        onSegment: (session, turn, segment) => roleplay.perform(session, turn, segment, scene),
        onInterrupt: () => roleplay.stop(),
        onExit: () => desk.close("roleplay"),
        createHeaderAccessory: () => usageChip.createButton(),
      })
    : null;
  if (roleplayPanel || transport.mode !== "space") {
    menu.register({
      id: "roleplay",
      title: "롤플레잉",
      icon: "roleplay",
      order: 1,
      ...(roleplayPanel ? {} : { disabled: true, note: "준비 중" }),
    });
  }
  let catalog = new Map<string, SceneSource>();
  const standbyScript = (): ScriptSource | null => {
    const source = catalog.get(DEFAULT_HOME_SCENE.id);
    return source ? { clips: source.manifest.clips, address: sceneFileAddress(source, location.href) } : null;
  };
  let rememberChoice = false;
  let sceneChosen = false;
  let requested = activeScene;
  let catalogTurn = 0;
  let noticeTimer: number | undefined;
  const sceneNotice = byId("scene-notice");
  const greetingNotice = passingNotice(sceneNotice, () => window.clearTimeout(noticeTimer));
  let shownPortrait: string | undefined;
  let shownName = CHARACTER_NAME;
  const drawingPanel = transport.drawing
    ? new DrawingPanel({
        port: transport.drawing,
        bust: drawingBust(transport, () => wardrobe?.figure?.entry ?? null),
        scenes: () => (wardrobe?.figure || wardrobe?.expected ? null : transport.drawingArt ?? null),
        speaker: () => shownName,
        usage: latestAutoUsage,
        isPhone,
        onExit: () => desk.close("drawing"),
      })
    : null;
  if (drawingPanel) menu.register({ id: "drawing", title: DRAWING_GAME_TITLE, icon: "drawing", order: 2 });
  const introduce = (name: string, portrait?: string) => {
    if (name === shownName && portrait === shownPortrait) return;
    shownName = name;
    shownPortrait = portrait;
    status.showName(name);
    dialogue.showSpeaker(name);
    chat.showSpeaker(name, portrait);
    desk.retitle("chat", `${withJosa(name, "과", "와")} 대화`);
    stage.nameFace(name);
    byId("status-panel").ariaLabel = `${name} 상태`;
    byId("dialogue").ariaLabel = `${name}의 말`;
  };
  const choice = new SceneChoice({
    show: async (id, source, signal) => {
      const figure = wardrobe?.figure ?? null;
      if (!figure && !stage.showsMaid) introduce(CHARACTER_NAME);
      const shown = await stage.load(id, source, signal, figure);
      if (shown) introduce(figure?.entry.name ?? CHARACTER_NAME, figure?.portrait);
      return shown;
    },
    unavailable: (id) => catalog.delete(id),
    selected: (id, unavailable) => {
      activeScene = id;
      settings.showScenes(id, catalog);
      window.clearTimeout(noticeTimer);
      sceneNotice.textContent = "";
      if (unavailable !== undefined) {
        const missingName = HOME_SCENES.find((scene) => scene.id === unavailable)?.name;
        const openedName = HOME_SCENES.find((scene) => scene.id === id)?.name ?? DEFAULT_HOME_SCENE.name;
        sceneNotice.textContent = `${missingName ? `‘${missingName}’ 장면은 지금 열 수 없습니다.` : "요청한 장면을 찾을 수 없습니다."} ${openedName} 장면을 엽니다.`;
        noticeTimer = window.setTimeout(() => (sceneNotice.textContent = ""), 4000);
      }
      if ((rememberChoice && unavailable === undefined) || (unavailable !== undefined && new URL(location.href).searchParams.has("scene"))) {
        const url = new URL(location.href);
        url.searchParams.set("scene", id);
        history.replaceState(history.state, "", url);
      }
      if (rememberChoice && unavailable === undefined) {
        try {
          writeStored(HOME_SCENE_KEY, savedSceneName(id));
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
    readingScenes = true;
    const next = await transport.loadSceneCatalog();
    if (turn !== catalogTurn) return;
    catalog = new Map(next);
    settings.showScenes(activeScene, catalog);
    if (wardrobe?.settled) {
      await wardrobe.settled;
      if (turn !== catalogTurn) return;
    }
    readingScenes = false;
    await choice.choose(activeScene, catalog);
  };
  const describeStageVitals = () => {
    const { vitals } = stage;
    const show = stage.lastShow;
    const isLatest = show !== null && show.startedAt >= welcome.lastStart;
    const last = welcome.greetings === 0 ? null : { end: welcome.lastEnd, show: isLatest ? show : null, before: isLatest ? stage.previousShow : show };
    const summary = vitals ? describeVitals(vitals, visit, welcome.greetings, last) : describeGreetings(welcome.greetings);
    return welcome.previewIssue ? `${summary} · ${welcome.previewIssue}` : summary;
  };
  const lendRoom = (): TrialRoom | null => {
    const lent = stage.lend();
    if (!lent) return null;
    roomLent = true;
    coverRoom();
    const { layer, manifest, fileAddress, cutFiles } = lent;
    const { file, lines: scripts } = manifest.clips.get(WELCOME_CLIP)!;
    const cut = cutFiles?.get(file);
    const idle = manifest.clips.get(REST_CLIP)?.file;
    const voiceFile = scripts?.[0].cues.at(-1)?.voice;
    const hud = byId("hud");
    const talk = dialogue.rehearse();
    return {
      layer,
      fps: manifest.fps,
      phone: cut === undefined ? null : fileAddress(cut),
      whole: fileAddress(file),
      rest: idle === undefined ? null : fileAddress(idle),
      voiceOn: spokenAloud() && voiceFile !== undefined,
      prepareVoice: async () => {
        const voice = await sound.prepare(fileAddress(voiceFile!));
        return () => {
          const handle = voice.play(0, 0);
          return () => handle.stop();
        };
      },
      show: (view) => {
        hud.dataset.trial = view;
        if (view === "video") talk.hush();
        else talk.say(dialogues.welcome.map(({ ko }) => ko).join(" "));
      },
      giveBack: () => {
        delete hud.dataset.trial;
        talk.end();
        roomLent = false;
        stage.takeBack();
        coverRoom();
      },
    };
  };
  const trialBar = new TrialBar(byId("stage").parentElement!, () => videoTrial.stop("user"));
  let vitalsBeforeTrial: string | null = null;
  const videoTrial: VideoTrial = new VideoTrial({
    block: () => {
      if (!stage.mayLend) return "방을 준비하는 중입니다.";
      return welcome.underway ? "인사 중입니다. 끝난 뒤 다시 눌러 주세요." : previewBlock();
    },
    prepare: () => {
      vitalsBeforeTrial = describeStageVitals();
      desk.close("settings");
      if (spokenAloud()) sound.unlock();
    },
    greet: () => welcome.preview(() => {}),
    greetingShow: (startedAfter) => {
      const show = stage.lastShow;
      return show && show.startedAt >= startedAfter ? show : null;
    },
    greetingShare: () => stage.clipShare(WELCOME_CLIP),
    stopGreeting: () => welcome.stop("영상 시험"),
    joinParts: (on) => stage.joinParts(on),
    takeRoom: lendRoom,
    onStage: (step) => trialBar.show(step),
    onDone: (result: TrialResult) => {
      trialBar.hide();
      trialReport.show(result, vitalsBeforeTrial);
      if (result.endedBy === "interruption") return;
      desk.open("settings");
      trialReport.reveal();
    },
  });
  const trialReport = new TrialReport({
    available: () => keepsWholeClips() && (stage.mayLend || videoTrial.underway),
    start: () => videoTrial.start(),
    device: readDevice,
  });
  const settings = new SettingsWindow({
    modelUrl,
    cueUrl,
    runPlace,
    onVoice: ({ on, volume }) => {
      sound.setVolume(on ? volume : 0);
      byId("sound-prompt").hidden = !on;
      voiceAudible = on && volume > 0;
      welcome.poke();
      emotions.retryPreload();
    },
    onReactions: ({ touch, lineVoice, autonomy: level }) => {
      touchOn = touch;
      lines.setVoice(lineVoice);
      autonomy.setLevel(level);
      lineVoiceOn = lineVoice;
      welcome.poke();
      emotions.retryPreload();
    },
    onUsage: (usage) => {
      status.showUsage(usage);
      usageWindow.showManual(usage);
    },
    chooseScene: (id) => {
      if (!catalog.has(id)) return;
      catalogTurn++;
      readingScenes = false;
      rememberChoice = true;
      sceneChosen = true;
      void choice.choose(id, catalog);
    },
    ...(wardrobe && {
      chooseMaid: (id: string | null) => wardrobe.choose(id),
      watchMaids: (on: boolean) => wardrobe.watch(on),
    }),
    reloadClips: () => {
      void reloadScenes();
      void lines.findVoices();
      void emotions.findSounds();
    },
    previewWelcome: () => welcome.preview(() => {
      desk.close("settings");
      sound.unlock();
    }),
    describeVitals: describeStageVitals,
    trial: trialReport,
  });
  const routineWindow = transport.mode === "space" ? new RoutineWindow(transport.routines) : null;
  const todoWindow = routineWindow ?? new TodoWindow((count) => menu.showCount("todo", count), () => situations.todoDone());
  desk = new WindowDesk(
    byId("desk"),
    [
      {
        id: "chat",
        title: "뮤즈와 대화",
        content: chat.element,
        firstSpot: { x: 1, y: 0.42 },
        onOpen: () => {
          chat.markSeen();
          void inbox.refreshHistory?.();
        },
        fillsScreen: isPhone,
        dock: (size) => {
          const zones = stage.museZones();
          return dockChat(
            size,
            dockWidth(parseFloat(getComputedStyle(document.documentElement).fontSize)),
            zones?.face ?? shownRects("#face")[0],
            shownRects("#menu button"),
            zones?.upperBody,
          );
        },
      },
      {
        id: "todo", title: "할 일", content: todoWindow.element, firstSpot: { x: 0.12, y: 0.48 }, fillsScreen: isPhone,
        onOpen: () => routineWindow?.open(), onClose: () => routineWindow?.close(),
      },
      { id: "notice", title: "알림", content: notices.element, firstSpot: { x: 0.15, y: 0.58 }, fillsScreen: isPhone, onOpen: () => notices.markSeen() },
      { id: "settings", title: "설정", content: settings.element, firstSpot: { x: 0.94, y: 0.44 }, fillsScreen: isPhone, onOpen: () => settings.opened(), onClose: () => settings.closed() },
      {
        id: "usage",
        title: "사용량",
        content: usageWindow.element,
        firstSpot: { x: 0.97, y: 0.5 },
        fillsScreen: isPhone,
        onOpen: () => {
          usageWindow.opened();
          if (!usageAnchor) void usageFeed.load();
        },
        onClose: () => { usageAnchor = null; },
      },
      ...(roleplayPanel
        ? [{
            id: "roleplay",
            title: "롤플레잉",
            content: roleplayPanel.element,
            firstSpot: { x: 1, y: 0.42 },
            fillsScreen: () => isPhone() || roleplayImmersive,
            dock: (size: Size) => {
              const zones = stage.museZones();
              const faceOnly = shownRects("#face")[0];
              return placeRoleplay(
                size,
                parseFloat(getComputedStyle(document.documentElement).fontSize),
                zones ?? (faceOnly ? { face: faceOnly } : null),
                shownRects("#menu button"),
              );
            },
            onOpen: () => roleplayPanel.open(),
            onClose: () => roleplayPanel.close(),
          }]
        : []),
      ...(drawingPanel
        ? [{
            id: "drawing",
            title: DRAWING_GAME_TITLE,
            content: drawingPanel.element,
            firstSpot: { x: 0.5, y: 0.4 },
            fillsScreen: isPhone,
            onOpen: () => drawingPanel.open(),
            onClose: () => drawingPanel.close(),
          }]
        : []),
    ],
    (openIds) => {
      menu.showOpen(openIds);
      fullScreenWindow = topFullScreenWindow(openIds);
      roleplayOpen = openIds.has("roleplay");
      coverRoom();
      backTrap.sync();
    },
    {
      anchorFor: (id) => {
        if (id !== "usage") return menu.buttonFor(id);
        return usageAnchor?.offsetWidth ? usageAnchor : status.usageButton;
      },
      arrange: (preferred, deskSize, others) =>
        clearPlacement(preferred, deskSize, stage.museZones(), {
          menu: shownRects("#menu button"),
          around: [...shownRects("#status-panel, #clock"), ...others],
        }),
    },
  );
  const stopTextSizeLayout = onTextSizeChange(() => stage.layOut());
  chat.reportUnseen();
  notices.reportUnseen();
  if (wardrobe?.expected) {
    const { glimpse, expected } = wardrobe;
    introduce(expected.name, glimpse?.portrait ?? maidSilhouette);
    sceneNotice.textContent = `‘${expected.name}’ 그림을 불러오는 중입니다.`;
    if (glimpse) stage.showOpeningMaid({ src: glimpse.opening, size: glimpse, face: glimpse.face });
  }
  const stopHydration = onStorageHydrated(() => {
    wardrobe?.restored();
    notices.reload();
    chat.reloadSeen();
    dialogue.reload();
    settings.reload();
    desk.reload();
    const stored = requestedScene(query, readStored(HOME_SCENE_KEY));
    if (sceneChosen || stored === requested) return;
    requested = activeScene = stored;
    settings.showScenes(activeScene, catalog);
    if (catalog.size === 0) {
      if (!wardrobe?.expected) stage.showOpeningScene(activeScene);
      return;
    }
    rememberChoice = false;
    void choice.choose(activeScene, catalog);
  });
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
        stage.refreshScenery();
      },
      reportAppError,
    );
  const fullscreenControl = transport.showFullscreenButton
    ? mountFullscreenControl(byId("hud"), (message) => {
      window.clearTimeout(noticeTimer);
      sceneNotice.textContent = message;
      noticeTimer = window.setTimeout(() => (sceneNotice.textContent = ""), 4000);
    })
    : null;
  const replyBanner = inbox.onReplyNotice ? mountReplyBanner(byId("notes")) : null;
  const replyInbox = {
    onReplyNotice: inbox.onReplyNotice,
    retry: inbox.retry && (async (text: string, turnId?: number) => {
      const finish = chat.beginRetry(turnId);
      try {
        return await inbox.retry!(text, turnId);
      } finally {
        finish();
      }
    }),
  };
  const stopReplyNotice = connectReplyNotices(replyInbox, [
    { show: (notice, resend) => replyBanner?.show(notice, resend), clear: () => replyBanner?.clear() },
    { show: ({ message }, resend) => chat.showRetry(message, resend), clear: () => chat.clearRetry() },
  ], {
    sendFailed: labels?.sendFailed,
    onTrouble: () => (waitingForReplySince = 0),
  });
  const stopTurnUpdates = inbox.onTurnUpdate?.((id, activity, lines) => chat.showTurn(id, activity, lines));
  const saveBanner = transport.onSaveNotice ? mountReplyBanner(byId("notes"), "save-banner") : null;
  const stopSaveNotice = transport.onSaveNotice?.((message) => {
    if (message) saveBanner?.show({ kind: "error", message });
    else saveBanner?.clear();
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
      emotions.stop();
      disposeSettings?.();
    },
    resumeStage: () => stage.resume(),
  });
  const director = new CueDirector(
    {
      setExpression: (name) => {
        stage.express(name);
        reactions.express(name);
      },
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

  const hear = (cue: Cue, ageSeconds: number, isSnapshot: boolean, lineAt?: number) => {
    if (shownLine(cue) || cue.audio) videoTrial.stop("interruption", "답변이 와서 멈췄습니다.");
    openFromCue(cue, isSnapshot);
    const saidAt = Date.now() - ageSeconds * 1000;
    reactions.answered(saidAt);
    const text = shownLine(cue);
    if (!isSnapshot && (text || cue.audio)) {
      if (saidAt >= waitingForReplySince) waitingForReplySince = 0;
      welcome.reply();
    }
    if (text || cue.audio || cue.holdSec === null) lines.giveWay();
    reactions.together(() => dialogue.hear(cue, ageSeconds, director.apply(cue, ageSeconds)));
    if (!text || cue.holdSec === null) return;
    const line = { key: `muse:${cue.id}:${text}`, text, at: lineAt ?? saidAt };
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
    if (transport.mode === "http") waitingForReplySince = Math.max(waitingForReplySince, readAt);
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

  settings.showStage({ kind: "loading", retrying: false });
  settings.showScenes(activeScene, catalog);
  await Promise.all([
    reloadScenes(),
    lines.findVoices(),
    emotions.findSounds(),
    inbox.loadHistory?.().then((history) => chat.addHistory(history)).catch((error) => {
      console.warn("chat history failed", error);
      chat.showHistoryProblem();
    }),
    transport.prepareRoom?.().catch(() => {}),
  ]);
  let stopPresence: (() => void) | undefined;
  const greetingTimer = window.setTimeout(() => {
    stopPresence = watchPresence(presence, () => situations.arrived());
    greeted = true;
    if (!document.hidden && !welcome.underway) stage.forgoClip(WELCOME_CLIP);
    emotions.preload();
  }, GREETING_DELAY_MS);
  let warmingTouchVoice = false;
  const touchVoiceTimer = transport.warmNextTouchVoice && window.setInterval(async () => {
    if (warmingTouchVoice || !greeted || !stage.videoStarted || welcome.underway || stage.gesturing) return;
    if (!spokenAloud() || !sound.status().unlocked || document.hidden || roomIsCovered) return;
    if (!reactions.calm || dialogue.speaking || scripted.speechPending || lines.voicing || awaitsReply()) return;
    if (Date.now() - lastTypedAt <= TYPING_REST_MS) return;
    warmingTouchVoice = true;
    try {
      if (!await transport.warmNextTouchVoice!()) window.clearInterval(touchVoiceTimer);
    } finally {
      warmingTouchVoice = false;
    }
  }, 500);
  return {
    dispose() {
      videoTrial.stop("interruption");
      window.clearTimeout(greetingTimer);
      window.clearInterval(touchVoiceTimer);
      stopPresence?.();
      stopTextSizeLayout();
      wardrobe?.dispose();
      settings.dispose();
      routineWindow?.close();
      document.removeEventListener("visibilitychange", onVisibility);
      welcome.dispose();
      scripted.stop();
      emotions.dispose();
      stopCues();
      stopReceipts();
      stopReplyNotice();
      stopTurnUpdates?.();
      chat.stopReplyActivity();
      replyAnnouncement.remove();
      stopSaveNotice?.();
      replyBanner?.dispose();
      saveBanner?.dispose();
      fullscreenControl?.dispose();
      roleplayPanel?.dispose();
      drawingPanel?.dispose();
      voice.stopSpeech();
      voiceDesk.leave();
      choice.cancel();
      stage.dispose();
      stopHydration();
      disposeSettings?.();
    },
  };
}
