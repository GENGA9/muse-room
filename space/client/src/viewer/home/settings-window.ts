// @ts-nocheck
import type { RunPlace } from "../config";
import { createElement } from "../desktop/dom";
import { VISIBLE_HOME_SCENES, type HomeScene } from "../home-scenes.mjs";
import { type AutonomyLevel } from "./autonomy";
import { parseReactionSettings, type ReactionSettings } from "./reaction-settings";
import { MaidPicker } from "./maid-picker";
import type { MaidBoard } from "./maid-wardrobe";
import type { SceneCatalog } from "./scene-choice";
import { describeStage, type StageStatus } from "./stage-status";
import { isRecord, readStored, writeStored } from "./storage";
import { getTextSize, onTextSizeChange, setTextSize, TEXT_SIZES } from "./text-size";
import { formatMoment } from "./time-format";
import { parsePercent, parseUsage, type UsageNote } from "./usage";
import { latestAutoUsage, latestServerTime } from "./usage-reading";
import { percentText } from "./usage-week";

const VOICE_KEY = "muse.home.voice";
const USAGE_KEY = "muse.home.usage";
const REACTIONS_KEY = "muse.home.reactions";
const VITALS_EVERY_MS = 1000;

const AUTONOMY_NAMES: Readonly<Record<AutonomyLevel, string>> = { off: "끔", some: "가끔", often: "자주" };

export interface VoiceSetting {
  on: boolean;
  volume: number;
}

export interface SettingsHost {
  modelUrl?: string;
  cueUrl: string;
  runPlace: RunPlace;
  onVoice(voice: VoiceSetting): void;
  onReactions(reactions: ReactionSettings): void;
  onUsage(usage: UsageNote | null): void;
  chooseScene(id: string): void;
  chooseMaid?(id: string | null): void;
  watchMaids?(on: boolean): void;
  reloadClips(): void;
  previewWelcome(): string | null;
  describeVitals?(): string | null;
  trial?: { readonly element: HTMLElement; refresh(): void };
}

export async function avatarModeAvailable(page: string, modelUrl: string): Promise<boolean> {
  try {
    const options = { method: "HEAD", cache: "no-store", redirect: "error" } as const;
    const [screen, model] = await Promise.all([fetch(page, options), fetch(modelUrl, options)]);
    return screen.ok && model.ok &&
      screen.headers.get("Content-Type")?.startsWith("text/html") === true &&
      !model.headers.get("Content-Type")?.startsWith("text/html");
  } catch {
    return false;
  }
}

function recallVoice(): VoiceSetting {
  const stored = readStored(VOICE_KEY);
  if (!isRecord(stored)) return { on: true, volume: 1 };
  const { on, volume } = stored;
  return { on: on !== false, volume: typeof volume === "number" && volume >= 0 && volume <= 1 ? volume : 1 };
}

function createGroup(title: string, ...content: HTMLElement[]): HTMLFieldSetElement {
  const group = createElement("fieldset");
  group.append(createElement("legend", { textContent: title }), ...content);
  return group;
}

function createSwitch(name: string, checked: boolean, onSwitch: (on: boolean) => void): HTMLLabelElement {
  const label = createElement("label", { className: "switch" });
  const input = createElement("input", { type: "checkbox", checked });
  input.addEventListener("change", () => onSwitch(input.checked));
  label.append(input, createElement("span", { textContent: name }));
  return label;
}

function describeAutoUsage(): string {
  const reading = latestAutoUsage();
  if (!reading) return "자동으로 읽은 값을 쓰고 있습니다.";
  return `${percentText(reading.remaining)} 남음 · ${formatMoment(reading.readAt, latestServerTime())}에 자동으로 읽었습니다.`;
}

function createPlace(name: string, detail: string | null, input: Partial<HTMLInputElement>): HTMLLabelElement {
  const label = createElement("label", { className: "place" });
  const text = createElement("span");
  text.append(createElement("b", { textContent: name }));
  if (detail !== null) text.append(createElement("small", { textContent: detail }));
  label.append(createElement("input", { type: "radio", name: "place", ...input }), text);
  return label;
}

function createRunPlaces({ runPlace, cueUrl }: SettingsHost): HTMLLabelElement[] {
  const address = URL.canParse(cueUrl) ? new URL(cueUrl).host : cueUrl;
  const cloud = runPlace === "cloud";
  const space = runPlace === "space";
  if (space) {
    return [createPlace("뮤즈 스페이스", "스페이스 안에서 실행 중", { value: "space", checked: true, disabled: true })];
  }
  return [
    createPlace("내 컴퓨터", cloud ? "PC판에서 사용" : address, { value: "local", checked: !cloud, disabled: cloud }),
    createPlace("뮤즈 클라우드", cloud ? address : "확인 중", { value: "cloud", checked: cloud, disabled: !cloud }),
  ];
}

export class SettingsWindow {
  readonly element = createElement("div", { className: "settings" });
  private readonly usageInput = createElement("input", { type: "text", inputMode: "numeric", maxLength: 3, placeholder: "0~100", ariaLabel: "남은 사용량 퍼센트" });
  private readonly usageNote = createElement("p", { className: "hint" });
  private usageForm!: HTMLFormElement;
  private autoUsage = false;
  private readonly clipNote = createElement("p", { className: "hint" });
  private readonly previewNote = createElement("p", { className: "hint" });
  private readonly clipDetail = createElement("details", { className: "clip-detail", hidden: true });
  private readonly clipDetailText = createElement("p", { className: "hint" });
  private readonly vitalsText = createElement("p", { className: "hint", hidden: true });
  private vitalsTimer: ReturnType<typeof setInterval> | undefined;
  private shown = false;
  private readonly scenes = new Map<string, { label: HTMLElement; input: HTMLInputElement }>();
  private modeGroup: HTMLFieldSetElement | null = null;
  private readonly modeNote = createElement("p", { className: "hint", hidden: true, textContent: "교체한 메이드는 앉은 자세로만 보입니다." });
  private readonly maids: MaidPicker | null;
  private voice = recallVoice();
  private reactions = parseReactionSettings(readStored(REACTIONS_KEY));
  private readonly syncControls: Array<() => void> = [];
  private stopWatchingTextSize: (() => void) | undefined;
  private usage = parseUsage(readStored(USAGE_KEY));

  constructor(private readonly host: SettingsHost, scenes: readonly HomeScene[] = VISIBLE_HOME_SCENES) {
    const modeGroup = this.createModeGroup(scenes);
    this.modeGroup = modeGroup;
    this.maids = host.chooseMaid ? new MaidPicker((id) => host.chooseMaid?.(id)) : null;
    if (this.maids) modeGroup?.append(this.modeNote);
    this.clipDetail.append(createElement("summary", { textContent: "자세히" }), this.clipDetailText);
    if (host.describeVitals) this.clipDetail.append(this.vitalsText);
    this.clipDetail.addEventListener("toggle", () => this.followVitals());
    this.previewNote.setAttribute("role", "status");
    this.element.append(
      this.createTextSizeGroup(),
      createGroup("실행 위치", ...createRunPlaces(host)),
      ...(this.maids ? [createGroup("메이드", ...this.maids.content)] : []),
      ...(modeGroup ? [modeGroup] : []),
      createGroup("목소리", ...this.createVoiceControls()),
      createGroup("반응", ...this.createReactionControls()),
      createGroup("뮤즈 남은 사용량", this.usageForm = this.createUsageForm(), this.usageNote),
      createGroup("캐릭터 영상", this.clipNote, this.createPreviewButton(), this.previewNote, ...(host.trial ? [host.trial.element] : []), this.clipDetail, this.createReloadButton()),
    );
    this.applyVoice(false);
    this.applyReactions(false);
    this.applyUsage();
  }

  private createTextSizeGroup(): HTMLFieldSetElement {
    const options = createElement("div", { className: "text-size-options" });
    const radios = TEXT_SIZES.map(({ scale, label }) => {
      const option = createPlace(label, null, { name: "text-size", value: String(scale) });
      const input = option.querySelector("input")!;
      input.addEventListener("change", () => {
        if (input.checked) setTextSize(scale);
      });
      options.append(option);
      return { scale, input };
    });
    const refresh = () => {
      const size = getTextSize();
      for (const { scale, input } of radios) input.checked = scale === size;
    };
    refresh();
    this.stopWatchingTextSize = onTextSizeChange(refresh);
    return createGroup("글자 크기", options);
  }

  reload(): void {
    this.voice = recallVoice();
    this.reactions = parseReactionSettings(readStored(REACTIONS_KEY));
    this.usage = parseUsage(readStored(USAGE_KEY));
    for (const sync of this.syncControls) sync();
    this.applyVoice(false);
    this.applyReactions(false);
    this.applyUsage();
  }

  private createModeGroup(scenes: readonly HomeScene[]): HTMLFieldSetElement | null {
    const visible = scenes.filter(({ legacy }) => !legacy);
    if (visible.length <= 1) return null;
    const group = createGroup(
      "모드",
      ...visible.map(({ id, name }) => {
        const label = createPlace(name, null, { name: "scene", value: id });
        const input = label.querySelector("input")!;
        this.scenes.set(id, { label, input });
        input.addEventListener("change", () => {
          if (input.checked) this.host.chooseScene(id);
        });
        return label;
      }),
    );
    group.hidden = true;
    return group;
  }

  showAutoUsage(active: boolean): void {
    if (this.autoUsage === active && !active) return;
    this.autoUsage = active;
    this.describeUsage();
  }

  focusUsage(): void {
    this.usageInput.focus();
    this.usageInput.select();
  }

  showStage(status: StageStatus): void {
    const { summary, detail } = describeStage(status);
    this.clipNote.textContent = summary;
    this.clipDetailText.textContent = detail ?? "";
    this.showVitals();
  }

  showMaids(board: MaidBoard): void {
    this.maids?.show(board);
    this.modeNote.hidden = !board.worn;
    for (const { input } of this.scenes.values()) input.disabled = board.worn;
  }

  opened(): void {
    if (!this.shown) this.host.watchMaids?.(true);
    this.shown = true;
    this.host.trial?.refresh();
    this.followVitals();
  }

  closed(): void {
    if (this.shown) this.host.watchMaids?.(false);
    this.shown = false;
    this.followVitals();
  }

  dispose(): void {
    this.stopWatchingTextSize?.();
    this.closed();
  }

  private followVitals(): void {
    clearInterval(this.vitalsTimer);
    this.showVitals();
    if (this.shown && this.clipDetail.open && !this.vitalsText.hidden) this.vitalsTimer = setInterval(() => this.showVitals(), VITALS_EVERY_MS);
  }

  private showVitals(): void {
    const vitals = this.host.describeVitals?.() ?? null;
    this.vitalsText.hidden = vitals === null;
    this.vitalsText.textContent = vitals ?? "";
    this.clipDetailText.hidden = this.clipDetailText.textContent === "";
    this.clipDetail.hidden = this.clipDetailText.hidden && this.vitalsText.hidden;
  }

  showScenes(id: string, catalog: SceneCatalog): void {
    let offered = 0;
    for (const [scene, { label, input }] of this.scenes) {
      label.hidden = !catalog.has(scene);
      input.checked = scene === id;
      if (!label.hidden) offered++;
    }
    if (this.modeGroup) this.modeGroup.hidden = offered <= 1;
  }

  private createVoiceControls(): HTMLElement[] {
    const power = createSwitch("목소리 켜기", this.voice.on, (on) => {
      this.voice.on = on;
      refresh();
      this.applyVoice();
    });
    const slider = createElement("label", { className: "volume" });
    const volumeInput = createElement("input", { type: "range", min: "0", max: "100", step: "5", valueAsNumber: this.voice.volume * 100 });
    const volumeOutput = createElement("output");
    slider.append(createElement("span", { textContent: "음량" }), volumeInput, volumeOutput);

    const refresh = () => {
      volumeInput.disabled = !this.voice.on;
      volumeOutput.textContent = `${Math.round(this.voice.volume * 100)}%`;
    };
    volumeInput.addEventListener("input", () => {
      this.voice.volume = volumeInput.valueAsNumber / 100;
      refresh();
      this.applyVoice();
    });
    refresh();
    this.syncControls.push(() => {
      power.querySelector("input")!.checked = this.voice.on;
      volumeInput.valueAsNumber = this.voice.volume * 100;
      refresh();
    });
    return [power, slider];
  }

  private createReactionControls(): HTMLElement[] {
    const change = (changed: Partial<ReactionSettings>) => {
      Object.assign(this.reactions, changed);
      this.applyReactions();
    };
    const { touch, lineVoice, autonomy } = this.reactions;
    const levels = createElement("div", { className: "levels" });
    levels.setAttribute("role", "radiogroup");
    levels.setAttribute("aria-label", "스스로 움직이기");
    levels.append(
      createElement("span", { textContent: "스스로 움직이기" }),
      ...(Object.keys(AUTONOMY_NAMES) as AutonomyLevel[]).map((level) => {
        const label = createElement("label");
        const input = createElement("input", { type: "radio", name: "autonomy", value: level, checked: level === autonomy });
        input.addEventListener("change", () => change({ autonomy: level }));
        label.append(input, createElement("span", { textContent: AUTONOMY_NAMES[level] }));
        return label;
      }),
    );
    const touchSwitch = createSwitch("만지기 반응", touch, (on) => change({ touch: on }));
    const lineVoiceSwitch = createSwitch("짧은 대사 음성", lineVoice, (on) => change({ lineVoice: on }));
    this.syncControls.push(() => {
      touchSwitch.querySelector("input")!.checked = this.reactions.touch;
      lineVoiceSwitch.querySelector("input")!.checked = this.reactions.lineVoice;
      for (const input of Array.from(levels.querySelectorAll("input"))) input.checked = input.value === this.reactions.autonomy;
    });
    return [touchSwitch, lineVoiceSwitch, levels];
  }

  private createUsageForm(): HTMLFormElement {
    const form = createElement("form", { className: "usage-form" });
    const forget = createElement("button", { type: "button", className: "secondary", textContent: "미확인으로" });
    form.append(this.usageInput, createElement("span", { textContent: "%" }), createElement("button", { type: "submit", textContent: "적기" }), forget);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const percent = parsePercent(this.usageInput.value);
      if (percent === null) {
        this.usageNote.textContent = "0부터 100 사이의 숫자로 적어 주세요.";
        return;
      }
      this.saveUsage({ percent, at: Date.now() });
    });
    forget.addEventListener("click", () => this.saveUsage(null));
    return form;
  }

  private createReloadButton(): HTMLButtonElement {
    const button = createElement("button", { type: "button", className: "secondary", textContent: "영상 다시 불러오기" });
    button.addEventListener("click", () => this.host.reloadClips());
    return button;
  }

  private createPreviewButton(): HTMLButtonElement {
    const button = createElement("button", { type: "button", className: "secondary", textContent: "인사 보기" });
    button.style.minHeight = "44px";
    button.addEventListener("click", () => {
      this.previewNote.textContent = this.host.previewWelcome() ?? "";
      this.showVitals();
    });
    return button;
  }

  private saveUsage(usage: UsageNote | null): void {
    this.usage = usage;
    writeStored(USAGE_KEY, usage);
    this.applyUsage();
  }

  private applyUsage(): void {
    this.usageInput.value = this.usage ? String(this.usage.percent) : "";
    this.describeUsage();
    this.host.onUsage(this.usage);
  }

  private describeUsage(): void {
    this.usageForm.hidden = this.autoUsage;
    if (this.autoUsage) this.usageNote.textContent = describeAutoUsage();
    else if (this.usage) this.usageNote.textContent = `${formatMoment(this.usage.at)}에 직접 적은 값입니다.`;
    else this.usageNote.textContent = "자동으로 읽은 값이 없어 직접 적습니다.";
  }

  private applyReactions(persist = true): void {
    if (persist) writeStored(REACTIONS_KEY, this.reactions);
    this.host.onReactions(this.reactions);
  }

  private applyVoice(persist = true): void {
    if (persist) writeStored(VOICE_KEY, this.voice);
    this.host.onVoice(this.voice);
  }
}
