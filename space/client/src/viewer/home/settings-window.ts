import type { RunPlace } from "../config";
import { createElement } from "../desktop/dom";
import { HOME_SCENES } from "../home-scenes.mjs";
import type { StageStatus } from "./character-stage";
import { type AutonomyLevel } from "./autonomy";
import { parseReactionSettings, type ReactionSettings } from "./reaction-settings";
import type { SceneCatalog } from "./scene-choice";
import { isRecord, readStored, writeStored } from "./storage";
import { formatMoment } from "./time-format";
import { parsePercent, parseUsage, type UsageNote } from "./usage";

const VOICE_KEY = "muse.home.voice";
const USAGE_KEY = "muse.home.usage";
const REACTIONS_KEY = "muse.home.reactions";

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
  reloadClips(): void;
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

function createPlace(name: string, detail: string, input: Partial<HTMLInputElement>): HTMLLabelElement {
  const label = createElement("label", { className: "place" });
  const text = createElement("span");
  text.append(createElement("b", { textContent: name }), createElement("small", { textContent: detail }));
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
  private readonly scenes = new Map<string, { input: HTMLInputElement; detail: HTMLElement }>();
  private readonly voice = recallVoice();
  private readonly reactions = parseReactionSettings(readStored(REACTIONS_KEY));
  private usage = parseUsage(readStored(USAGE_KEY));

  constructor(private readonly host: SettingsHost) {
    this.element.append(
      createGroup("실행 위치", ...createRunPlaces(host)),
      createGroup("모드", this.createAvatarMode(), ...HOME_SCENES.map(({ id, name }) => {
        const label = createPlace(name, "준비 중", { name: "scene", value: id, disabled: true });
        const input = label.querySelector("input")!;
        const detail = label.querySelector("small")!;
        this.scenes.set(id, { input, detail });
        input.addEventListener("change", () => {
          if (input.checked) host.chooseScene(id);
        });
        return label;
      })),
      createGroup("목소리", ...this.createVoiceControls()),
      createGroup("반응", ...this.createReactionControls()),
      createGroup("뮤즈 남은 사용량", this.usageForm = this.createUsageForm(), this.usageNote),
      createGroup("캐릭터 영상", this.clipNote, this.createReloadButton()),
    );
    this.applyVoice();
    this.applyReactions();
    this.applyUsage();
  }

  private createAvatarMode(): HTMLElement {
    const page = "index.html";
    const label = createPlace("독립 아바타", "준비 중", { name: "scene", value: "avatar", disabled: true });
    const input = label.querySelector("input")!;
    const detail = label.querySelector("small")!;
    input.addEventListener("change", () => {
      if (input.checked && !input.disabled) location.assign(page);
    });
    const { modelUrl } = this.host;
    if (modelUrl === undefined) return label;
    void avatarModeAvailable(page, modelUrl).then((available) => {
      input.disabled = !available;
      detail.hidden = available;
    });
    return label;
  }

  showAutoUsage(active: boolean): void {
    if (this.autoUsage === active) return;
    this.autoUsage = active;
    this.describeUsage();
  }

  focusUsage(): void {
    this.usageInput.focus();
    this.usageInput.select();
  }

  showStage(status: StageStatus): void {
    this.clipNote.textContent = {
      loading: () => "불러오는 중",
      playing: (clips: string[]) => `재생 중 (${clips.join(", ")})`,
      still: () => status.kind === "still" && status.reducedMotion ? "정지 그림 (기기의 동작 줄이기 설정)" : "정지 그림",
      missing: () => "영상 준비 중",
    }[status.kind](status.kind === "playing" ? status.clips : []);
    if (status.kind === "missing") this.clipNote.textContent += `: ${status.reason}`;
  }

  showScenes(id: string, catalog: SceneCatalog): void {
    for (const [scene, { input, detail }] of this.scenes) {
      input.disabled = !catalog.has(scene);
      input.checked = scene === id;
      detail.textContent = input.disabled ? "준비 중" : "";
      detail.hidden = !input.disabled;
    }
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
    return [
      createSwitch("만지기 반응", touch, (on) => change({ touch: on })),
      createSwitch("짧은 대사 음성", lineVoice, (on) => change({ lineVoice: on })),
      levels,
    ];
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
    if (this.autoUsage) this.usageNote.textContent = "자동으로 읽는 중";
    else if (this.usage) this.usageNote.textContent = `${formatMoment(this.usage.at)}에 직접 적은 값입니다.`;
    else this.usageNote.textContent = "자동으로 읽은 값이 없어 직접 적습니다.";
  }

  private applyReactions(): void {
    writeStored(REACTIONS_KEY, this.reactions);
    this.host.onReactions(this.reactions);
  }

  private applyVoice(): void {
    writeStored(VOICE_KEY, this.voice);
    this.host.onVoice(this.voice);
  }
}
