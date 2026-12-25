// @ts-nocheck
import { createElement } from "../desktop/dom";
import { formatMoment } from "./time-format";
import type { UsageNote } from "./usage";
import { Battery, toneWarning, batteryTone } from "./usage-battery";
import {
  autoUsage, clockText, countdownText, dayUsedText, lastWeek, longMoment, paceOf, percentText, weekDays, weekdayText,
  type AutoUsage, type Pace, type UsageDay, type UsageState,
} from "./usage-week";
import "./usage-window.css";

const RENDER_MS = 30_000;
const DAY_COUNT = 7;

const PACE_TEXT: Record<Pace["level"], string> = {
  spent: "이번 주 한도를 다 썼어요",
  comfortable: "고르게 쓰는 것보다 여유 있어요",
  slight: "고르게 쓰는 것보다 조금 빨라요",
  fast: "고르게 쓰는 것보다 많이 빨라요",
};

export interface UsageWindowHost {
  now(): number;
  refresh(): Promise<void>;
  editManual(): void;
}

interface DayColumn {
  button: HTMLButtonElement;
  value: HTMLElement;
  battery: Battery;
  name: HTMLElement;
}

function dayDescription({ start, phase, used }: UsageDay): string {
  const when = `${longMoment(start)}부터 하루`;
  if (phase === "future") return `${when} · 아직 오지 않은 날`;
  if (used === null) return `${when} · 기록 없음`;
  return `${when} · ${used > 0 ? `${percentText(used)} 사용` : "1% 미만 사용"}${phase === "today" ? " (지금까지)" : ""}`;
}

export class UsageWindow {
  readonly element = createElement("div", { className: "usage-view" });
  private readonly headline = createElement("b");
  private readonly battery = new Battery({ size: "large" });
  private readonly marker = createElement("i", { className: "usage-marker" });
  private readonly markerRow = createElement("span", { className: "usage-marker-row" });
  private readonly pace = createElement("p", { className: "usage-pace" });
  private readonly markerNote = createElement("p", { className: "usage-marker-note", textContent: "▲ 고르게 썼다면 지금 여기까지 남아요" });
  private readonly warning = createElement("p", { className: "usage-warning" });
  private readonly problem = createElement("p", { className: "usage-problem", role: "status" });
  private readonly countdown = createElement("b");
  private readonly resetDate = createElement("span");
  private readonly readAt = createElement("small");
  private readonly refreshButton = createElement("button", { type: "button", className: "secondary", textContent: "새로 고침" });
  private readonly manualButton = createElement("button", { type: "button", className: "secondary", textContent: "설정에서 직접 적기" });
  private readonly meta = createElement("div", { className: "usage-meta" });
  private readonly week = createElement("section", { className: "usage-week" });
  private readonly weekHint = createElement("small");
  private readonly days: DayColumn[] = [];
  private readonly dayDetail = createElement("p", { className: "usage-day-detail" });
  private readonly previous = createElement("p", { className: "usage-previous" });
  private state: UsageState | null = null;
  private manual: UsageNote | null = null;
  private currentDays: UsageDay[] = [];
  private chosenDay: number | null = null;
  private refreshing = false;
  private unlockTimer: number | undefined;

  constructor(private readonly host: UsageWindowHost) {
    const title = createElement("p", { className: "usage-headline" });
    title.append(createElement("span", { textContent: "남은 사용량" }), this.headline);
    this.markerRow.append(this.marker);
    const top = createElement("section", { className: "usage-top" });
    top.append(title, this.battery.element, this.markerRow, this.pace, this.markerNote, this.warning, this.problem);

    const when = createElement("p");
    when.append(this.countdown, this.resetDate);
    const reading = createElement("div", { className: "usage-reading" });
    reading.append(this.readAt, this.refreshButton, this.manualButton);
    this.meta.append(when, reading);

    const weekTitle = createElement("header");
    weekTitle.append(createElement("h3", { textContent: "이번 주 하루하루" }), this.weekHint);
    const chart = createElement("div", { className: "usage-days" });
    for (let index = 0; index < DAY_COUNT; index++) chart.append(this.createDay(index));
    this.dayDetail.setAttribute("aria-live", "polite");
    this.week.append(weekTitle, chart, this.dayDetail);

    this.element.append(top, this.meta, this.week, this.previous);
    this.refreshButton.addEventListener("click", () => void this.refresh());
    this.manualButton.addEventListener("click", () => host.editManual());
    window.setInterval(() => this.render(), RENDER_MS);
    this.render();
  }

  show(state: UsageState): void {
    this.state = state;
    this.render();
  }

  showManual(manual: UsageNote | null): void {
    this.manual = manual;
    this.render();
  }

  opened(): void {
    this.chosenDay = null;
    this.render();
    this.battery.replay();
    for (const { battery } of this.days) battery.replay();
  }

  private createDay(index: number): HTMLButtonElement {
    const button = createElement("button", { type: "button", className: "usage-day" });
    const value = createElement("span", { className: "usage-day-value" });
    const battery = new Battery({ vertical: true, size: "day" });
    const name = createElement("span", { className: "usage-day-name" });
    button.append(value, battery.element, name);
    const choose = () => {
      this.chosenDay = index;
      this.showDetail();
    };
    for (const type of ["pointerenter", "focus", "click"]) button.addEventListener(type, choose);
    this.days.push({ button, value, battery, name });
    return button;
  }

  private async refresh(): Promise<void> {
    this.refreshing = true;
    this.render();
    try {
      await this.host.refresh();
    } finally {
      this.refreshing = false;
      this.render();
    }
  }

  private render(): void {
    const now = this.host.now();
    const auto = autoUsage(this.state, now);
    const supported = this.state?.supported ?? false;
    const shown = auto?.remaining ?? this.manual?.percent ?? null;
    this.element.dataset.source = auto ? "auto" : "manual";

    this.headline.textContent = shown === null ? "미확인" : percentText(shown);
    this.battery.element.hidden = shown === null;
    if (shown !== null) this.battery.set(shown, { label: `남은 사용량 ${percentText(shown)}` });
    this.warning.textContent = shown === null ? "" : toneWarning(shown);
    this.warning.dataset.tone = batteryTone(shown ?? 100);
    this.warning.hidden = !this.warning.textContent;

    this.problem.textContent = this.problemText(auto);
    this.problem.hidden = !this.problem.textContent;
    this.renderPace(auto, now);
    this.renderMeta(auto, supported, now);
    this.renderWeek(auto, now);
  }

  private problemText(auto: AutoUsage | null): string {
    const { state } = this;
    if (!state) return "뮤즈 룸 서버에서 사용량을 아직 받지 못했어요.";
    if (!state.supported) return "이 컴퓨터에서는 뮤즈 사용량을 자동으로 읽을 수 없어요.";
    if (auto) return state.problem === "failed" ? `방금은 읽지 못했어요. ${formatMoment(auto.readAt, state.now)}에 읽은 값이에요.` : "";
    if (state.problem === "expired") return "초기화 시각이 지났어요. 새 값을 다시 읽는 중이에요.";
    if (state.problem === "failed") return "사용량을 읽지 못했어요. 잠시 뒤 다시 읽습니다.";
    if (state.problem === "unreadable") return "뮤즈가 알려 준 내용에서 사용량을 읽지 못했어요.";
    return "첫 값을 읽는 중이에요.";
  }

  private renderPace(auto: AutoUsage | null, now: number): void {
    const pace = auto ? paceOf(auto.used, auto.resetsAt, now) : null;
    for (const element of [this.pace, this.markerRow, this.markerNote]) element.hidden = pace === null;
    if (!pace) return;
    this.pace.textContent = PACE_TEXT[pace.level];
    this.pace.dataset.level = pace.level;
    this.marker.style.left = `${pace.evenRemaining}%`;
  }

  private renderMeta(auto: AutoUsage | null, supported: boolean, now: number): void {
    if (auto) {
      this.countdown.textContent = auto.resetsAt !== null ? countdownText(auto.resetsAt, now)
        : auto.resetsLabel ? `${auto.resetsLabel} 초기화` : "초기화 시각 읽지 못함";
      this.resetDate.textContent = auto.resetsAt !== null ? longMoment(auto.resetsAt) : "";
      this.readAt.textContent = `${formatMoment(auto.readAt, now)}에 읽음`;
    } else {
      this.countdown.textContent = this.manual ? "직접 적은 값" : "적은 값 없음";
      this.resetDate.textContent = this.manual ? `${formatMoment(this.manual.at, now)}에 적음` : "";
      const attempted = this.state?.readAt;
      this.readAt.textContent = supported && attempted ? `${clockText(attempted)}에 읽음` : "";
    }
    this.readAt.hidden = !this.readAt.textContent;
    this.refreshButton.hidden = !supported;
    this.manualButton.hidden = auto !== null;
    this.lockRefresh(now);
  }

  private lockRefresh(now: number): void {
    const wait = (this.state?.refreshableAt ?? now) - now;
    const busy = this.refreshing || (this.state?.reading ?? false);
    this.refreshButton.disabled = busy || wait > 0;
    this.refreshButton.textContent = busy ? "읽는 중" : "새로 고침";
    this.refreshButton.title = wait > 0 ? "30초에 한 번만 다시 읽어요" : "";
    window.clearTimeout(this.unlockTimer);
    if (wait > 0) this.unlockTimer = window.setTimeout(() => this.render(), wait + 50);
  }

  private renderWeek(auto: AutoUsage | null, now: number): void {
    const resetsAt = auto?.resetsAt ?? null;
    this.week.hidden = resetsAt === null;
    this.previous.hidden = true;
    if (!this.state || resetsAt === null) return;
    this.currentDays = weekDays(this.state.samples, resetsAt, now);
    const most = Math.max(1, ...this.currentDays.map(({ used }) => used ?? 0));
    this.weekHint.textContent = `하루는 ${clockText(resetsAt)}부터예요`;
    this.currentDays.forEach((day, index) => {
      const { button, value, battery, name } = this.days[index];
      const missing = day.phase !== "future" && day.used === null;
      button.dataset.phase = day.phase;
      button.toggleAttribute("data-missing", missing);
      value.textContent = missing ? "기록 없음" : day.used === null ? "" : dayUsedText(day.used);
      battery.set(((day.used ?? 0) / most) * 100, { tone: "full" });
      name.textContent = day.phase === "today" ? `${weekdayText(day.start)} 오늘` : weekdayText(day.start);
      button.setAttribute("aria-label", dayDescription(day));
    });
    this.showDetail();
    const before = lastWeek(this.state.samples, resetsAt);
    this.previous.hidden = before === null;
    if (before) this.previous.textContent = `지난주 ${before.final ? "최종" : "마지막 기록"} ${percentText(before.used)} 사용`;
  }

  private showDetail(): void {
    const today = this.currentDays.findIndex(({ phase }) => phase === "today");
    const index = this.chosenDay ?? Math.max(0, today);
    const day = this.currentDays[index];
    this.days.forEach(({ button }, at) => button.toggleAttribute("data-chosen", at === index));
    const text = day ? dayDescription(day) : "";
    if (this.dayDetail.textContent !== text) this.dayDetail.textContent = text;
  }
}
