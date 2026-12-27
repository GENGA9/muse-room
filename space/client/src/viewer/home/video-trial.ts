// @ts-nocheck
import { createElement } from "../desktop/dom";
import type { ShowRecord } from "./clip-player";
import { downloadWhole, type LineReading, probeLine } from "./video-trial-line";
import { fillAhead, type FillReading, pause, playFor } from "./video-trial-meter";
import { type GreetingReading, smoothnessOf, type TrialFacts, type TrialId, type TrialRun, TRIALS } from "./video-trial-verdict";

const PLAY_MS = 3500;
const SHORTEST_PLAY_MS = 2000;
const SPARE_SECONDS = 0.3;
const FILL_LIMIT_MS = 8000;
const REFILL_LIMIT_MS = 5000;
const SETTLE_MS = 400;
const WARM_UP_MS = 600;
const GREETING_WAIT_MS = 15_000;
const GREETING_MS = 8000;
const PIECED_WAIT_MS = 6000;
const PIECED_MS = 6500;
const ASK_AGAIN_FOR_MS = 2000;
const GREETING_CHECK_MS = 100;
const REPEATS_UNTIL_MS = 60_000;
const MEGABIT = 1_000_000;
const FIRST_ROUND: readonly TrialId[] = ["alone", "blurred", "clear", "together", "voiced", "unmeasured"];
const REPEATS: Readonly<Partial<Record<TrialId, readonly TrialId[]>>> = {
  alone: ["unmeasured"],
  blurred: ["clear", "blurred"],
  together: ["together"],
  voiced: ["voiced"],
};

export type TrialView = "video" | "blurred" | "clear";

export interface TrialRoom {
  layer: HTMLElement;
  fps: number;
  phone: string | null;
  whole: string;
  rest: string | null;
  prepareVoice(): Promise<() => () => void>;
  voiceOn: boolean;
  show(view: TrialView): void;
  giveBack(): void;
}

export interface TrialHost {
  block(): string | null;
  prepare(): void;
  greet(): string | null;
  greetingShow(startedAfter: number): ShowRecord | null;
  greetingShare(): number | null;
  stopGreeting(): void;
  joinParts?(on: boolean): void;
  takeRoom(): TrialRoom | null;
  onStage(stage: string): void;
  onDone(result: TrialResult): void;
}

export interface TrialResult extends Omit<TrialFacts, "seen"> {
  endedBy: "finish" | "user" | "interruption";
  reason: string | null;
  greetingProblem: string | null;
  skipped: string[];
  ms: number;
  fps: number;
}

type Findings = Omit<TrialResult, "endedBy" | "reason" | "ms">;

const freshFindings = (): Findings => ({ greeting: null, line: null, fill: null, neededMegabits: null, runs: [], greetingProblem: null, skipped: [], fps: 0 });

class TrialStop extends Error {
  constructor(
    readonly endedBy: "user" | "interruption",
    readonly reason: string | null,
  ) {
    super(reason ?? "");
  }
}

function empty(video: HTMLVideoElement): void {
  video.pause();
  video.removeAttribute("src");
  video.load();
}

function createVideo(): HTMLVideoElement {
  const video = createElement("video", { muted: true, playsInline: true, preload: "auto", tabIndex: -1 });
  video.disablePictureInPicture = true;
  video.play().catch(() => {});
  video.pause();
  return video;
}

export class VideoTrial {
  private running: AbortController | null = null;
  private cleanings: (() => void)[] = [];
  private found = freshFindings();
  private startedAt = 0;
  private window = PLAY_MS;

  constructor(
    private readonly host: TrialHost,
    private readonly probe: (url: string, signal: AbortSignal, onWhole: (file: Blob) => void) => Promise<LineReading> = probeLine,
    private readonly download: (url: string, signal: AbortSignal) => Promise<Blob | null> = downloadWhole,
  ) {}

  get underway(): boolean {
    return this.running !== null;
  }

  start(): string | null {
    if (this.running) return "이미 시험 중입니다.";
    const problem = this.host.block();
    if (problem) return problem;
    const running = (this.running = new AbortController());
    this.found = freshFindings();
    this.startedAt = performance.now();
    this.window = PLAY_MS;
    const videos = [createVideo(), createVideo()] as const;
    this.cleanings = [() => videos.forEach((video) => {
      empty(video);
      video.remove();
    })];
    this.host.prepare();
    void this.run(videos, running.signal).then(
      () => this.end(running, "finish", null),
      (error) => {
        if (error instanceof TrialStop) this.end(running, error.endedBy, error.reason);
        else this.end(running, "interruption", `시험 도중 오류가 났습니다(${error instanceof Error ? error.name : "Error"}).`);
      },
    );
    return null;
  }

  stop(endedBy: "user" | "interruption", reason: string | null = null): void {
    const { running } = this;
    if (!running) return;
    running.abort(new TrialStop(endedBy, reason));
    this.end(running, endedBy, reason);
  }

  private end(running: AbortController, endedBy: TrialResult["endedBy"], reason: string | null): void {
    if (this.running !== running) return;
    this.running = null;
    for (const clean of this.cleanings.reverse()) clean();
    this.cleanings = [];
    this.host.onDone({ ...this.found, endedBy, reason, ms: performance.now() - this.startedAt });
  }

  private async run(videos: readonly [HTMLVideoElement, HTMLVideoElement], signal: AbortSignal): Promise<void> {
    await this.watchGreeting(signal);
    await this.watchPieced(signal);
    const room = this.host.takeRoom();
    this.host.joinParts?.(true);
    if (!room) throw new TrialStop("interruption", "방을 비울 수 없었습니다.");
    this.cleanings.push(() => room.giveBack());
    this.found.fps = room.fps;
    const [video, rest] = videos;
    rest.loop = true;
    rest.style.zIndex = "1";
    video.style.zIndex = "2";
    room.layer.append(rest, video);
    room.show("video");
    await this.compare(room, video, rest, signal);
  }

  private async watchGreeting(signal: AbortSignal): Promise<void> {
    this.host.onStage("실제 인사를 그대로 재는 중");
    const { found } = this;
    found.greetingProblem = this.host.greet();
    if (found.greetingProblem) return;
    await this.followGreeting((reading) => (found.greeting = reading), GREETING_WAIT_MS, GREETING_MS, signal);
  }

  private async watchPieced(signal: AbortSignal): Promise<void> {
    const { host, found } = this;
    if (!host.joinParts || !found.greeting?.show?.joined) return;
    host.onStage("옛 방식 인사와 비교하는 중");
    this.cleanings.push(() => host.joinParts!(true));
    host.joinParts(false);
    const askedAt = performance.now();
    let problem = host.greet();
    while (problem && performance.now() - askedAt < ASK_AGAIN_FOR_MS) {
      await pause(GREETING_CHECK_MS, signal);
      problem = host.greet();
    }
    if (problem) return void found.skipped.push(`옛 방식 인사는 재지 못함(${problem})`);
    await this.followGreeting((reading) => (found.pieced = reading), PIECED_WAIT_MS, PIECED_MS, signal);
  }

  private async followGreeting(keep: (reading: GreetingReading) => void, waitLimitMs: number, watchMs: number, signal: AbortSignal): Promise<void> {
    const { host, found } = this;
    const askedAt = performance.now();
    let stopped = false;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      host.stopGreeting();
    };
    this.cleanings.push(stop);
    const read = (): ShowRecord | null => host.greetingShow(askedAt);
    let show = read();
    while ((show === null || show.firstPictureMs === null) && performance.now() - askedAt < waitLimitMs) {
      await pause(GREETING_CHECK_MS, signal);
      show = read();
    }
    const waitedMs = performance.now() - askedAt;
    const share = host.greetingShare();
    const note = () => keep({ waitedMs, share, show, fps: found.fps });
    note();
    const shownAt = performance.now();
    while (show?.firstPictureMs != null && show.running && !show.finished && performance.now() - shownAt < watchMs) {
      await pause(GREETING_CHECK_MS, signal);
      show = read() ?? show;
      note();
    }
    stop();
    await pause(SETTLE_MS, signal);
  }

  private async compare(room: TrialRoom, video: HTMLVideoElement, rest: HTMLVideoElement, signal: AbortSignal): Promise<void> {
    const { host, found } = this;
    if (found.greeting) found.greeting = { ...found.greeting, fps: room.fps };
    if (found.pieced) found.pieced = { ...found.pieced, fps: room.fps };
    const file = room.phone ?? room.whole;
    host.onStage("영상 서버 속도를 재는 중");
    let bytes: Blob | null = null;
    found.line = await this.probe(file, signal, (whole) => (bytes = whole));
    host.onStage("시험할 영상을 받는 중");
    const fill = (found.fill = await this.load(video, file, room.phone !== null, FILL_LIMIT_MS, signal));
    const { duration } = video;
    if (found.line.fileBytes !== null && Number.isFinite(duration)) found.neededMegabits = (found.line.fileBytes * 8) / MEGABIT / duration;
    this.fitWindow(fill);
    if (!this.covers(fill)) {
      await this.once("alone", room, video, rest, signal);
      found.skipped.push("영상이 다 오지 않아 나머지 비교는 하지 않음");
      return;
    }
    const play = (id: TrialId) => this.once(id, room, video, rest, signal);
    await this.warmUp(room, video, signal);
    const rough = new Set<TrialId>();
    for (const id of FIRST_ROUND) if ((await play(id)) === "rough") rough.add(id);
    const repeats = rough.has("alone") ? REPEATS.alone! : FIRST_ROUND.flatMap((id) => (rough.has(id) ? (REPEATS[id] ?? []) : []));
    for (const id of repeats) await this.again(id, play);
    await this.tryHeld(file, bytes, room, video, play, rough.has("alone"), signal);
    await this.tryWhole(room, video, rest, rough.has("alone"), signal);
    host.onStage("영상을 주소로 다시 받는 중");
    await this.load(video, file, room.phone !== null, REFILL_LIMIT_MS, signal);
    await this.warmUp(room, video, signal);
    await play("alone");
  }

  private async tryHeld(url: string, known: Blob | null, room: TrialRoom, video: HTMLVideoElement, play: (id: TrialId) => Promise<string | null>, aloneIsRough: boolean, signal: AbortSignal): Promise<void> {
    this.host.onStage("영상을 통째로 받는 중");
    const bytes = known ?? (await this.download(url, signal));
    signal.throwIfAborted();
    if (!bytes) return void this.found.skipped.push("영상을 통째로 받지 못해 아는 건너뜀");
    const address = URL.createObjectURL(bytes);
    this.cleanings.push(() => URL.revokeObjectURL(address));
    if (!this.covers(await this.load(video, address, room.phone !== null, REFILL_LIMIT_MS, signal))) {
      this.found.skipped.push("통째로 받은 영상을 기기가 열지 못해 아는 건너뜀");
      return;
    }
    await this.warmUp(room, video, signal);
    await play("held");
    if (aloneIsRough) await this.again("held", play);
  }

  private async warmUp(room: TrialRoom, video: HTMLVideoElement, signal: AbortSignal): Promise<void> {
    await playFor(video, { ms: WARM_UP_MS, fps: room.fps, covered: true, countsPictures: false, signal });
  }

  private async tryWhole(room: TrialRoom, video: HTMLVideoElement, rest: HTMLVideoElement, aloneIsRough: boolean, signal: AbortSignal): Promise<void> {
    if (room.phone === null) return void this.found.skipped.push("휴대폰용 영상이 없어 가를 원본으로 잼");
    const play = () => this.once("whole", room, video, rest, signal);
    this.host.onStage("원본 영상을 받는 중");
    await this.load(video, room.whole, false, REFILL_LIMIT_MS, signal);
    if ((await play()) === "rough" && !aloneIsRough) await this.again("whole", play);
  }

  private async again(id: TrialId, play: (id: TrialId) => Promise<unknown>): Promise<void> {
    if (performance.now() - this.startedAt < REPEATS_UNTIL_MS) await play(id);
    else this.found.skipped.push(`시간이 모자라 ${TRIALS[id].mark}는 한 번만 잼`);
  }

  private fitWindow({ covered, seconds }: FillReading): void {
    if (!covered) this.window = Math.min(PLAY_MS, Math.max(SHORTEST_PLAY_MS, (seconds - SPARE_SECONDS) * 1000));
  }

  private covers({ covered, seconds, stoppedByDevice }: FillReading): boolean {
    return covered || (stoppedByDevice && seconds >= this.secondsNeeded);
  }

  private get secondsNeeded(): number {
    return this.window / 1000 + SPARE_SECONDS;
  }

  private load(video: HTMLVideoElement, url: string, cut: boolean, limitMs: number, signal: AbortSignal): Promise<FillReading> {
    if (cut) video.dataset.cut = "";
    else delete video.dataset.cut;
    video.src = url;
    return fillAhead(video, this.secondsNeeded, limitMs, signal);
  }

  private async once(id: TrialId, room: TrialRoom, video: HTMLVideoElement, rest: HTMLVideoElement, signal: AbortSignal): Promise<string | null> {
    const { mark, name } = TRIALS[id];
    this.host.onStage(`${mark}. ${name}`);
    if (id === "voiced" && !room.voiceOn) {
      this.found.skipped.push("목소리가 꺼져 있어 바는 건너뜀");
      return null;
    }
    const startVoice = id === "voiced" ? await room.prepareVoice().catch(() => null) : null;
    signal.throwIfAborted();
    if (id === "voiced" && !startVoice) {
      this.found.skipped.push("음성을 받지 못해 바는 건너뜀");
      return null;
    }
    if (id === "together") {
      if (room.rest === null) return null;
      rest.src = room.rest;
      await fillAhead(rest, this.secondsNeeded, REFILL_LIMIT_MS, signal);
    }
    video.currentTime = 0;
    await pause(SETTLE_MS, signal);
    const fill = await fillAhead(video, this.secondsNeeded, REFILL_LIMIT_MS, signal);
    if (id === "together") rest.play().catch(() => {});
    room.show(id === "blurred" || id === "clear" ? id : "video");
    const silence = startVoice?.() ?? null;
    if (silence) this.cleanings.push(silence);
    try {
      const reading = await playFor(video, { ms: this.window, fps: room.fps, covered: this.covers(fill), countsPictures: id !== "unmeasured", signal });
      const run: TrialRun = { id, reading };
      this.found.runs = [...this.found.runs, run];
      return smoothnessOf(reading);
    } finally {
      silence?.();
      if (!signal.aborted) {
        room.show("video");
        if (id === "together") empty(rest);
      }
    }
  }
}
