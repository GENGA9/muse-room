import { createElement } from "../desktop/dom";
import type { ConnectionState } from "./connection";
import { icon } from "./icons";
import { formatMoment } from "./time-format";
import type { UsageNote } from "./usage";
import { Battery, batteryTone, toneWarning } from "./usage-battery";
import { percentText, resetPhrase, type AutoUsage } from "./usage-week";

const STALE_MS = 60 * 60_000;

const CONNECTION_TEXT: Record<ConnectionState, string> = {
  checking: "아바타 서버 확인 중",
  online: "아바타 서버 연결됨",
  offline: "아바타 서버 끊김",
};

export class StatusPanel {
  private readonly connection = createElement("p", { id: "connection" });
  private readonly usageValue = createElement("b");
  private readonly battery = new Battery();
  private readonly usageNote = createElement("small");
  private readonly usageWarning = createElement("small", { className: "usage-alert" });
  private manual: UsageNote | null = null;
  private auto: AutoUsage | null = null;
  readonly usageButton = createElement("button", { id: "usage", type: "button" });

  constructor(
    element: HTMLElement,
    characterName: string,
    editUsage: () => void,
    openUsage: () => void,
    private readonly connectionText: Record<ConnectionState, string> = CONNECTION_TEXT,
  ) {
    const name = createElement("h1");
    name.innerHTML = icon("ribbon");
    name.append(characterName);
    const heading = createElement("span", { textContent: "남은 사용량" });
    this.usageButton.append(heading, this.usageValue, this.battery.element, this.usageNote, this.usageWarning);
    this.usageButton.addEventListener("click", () => (this.auto ? openUsage : editUsage)());
    element.append(name, this.connection, this.usageButton);
    this.showConnection("checking");
    this.render();
  }

  showConnection(state: ConnectionState): void {
    this.connection.textContent = this.connectionText[state];
    this.connection.dataset.state = state;
  }

  showUsage(usage: UsageNote | null): void {
    this.manual = usage;
    this.render();
  }

  showAutoUsage(usage: AutoUsage | null, now: number): void {
    const appeared = usage !== null && this.auto === null;
    this.auto = usage;
    this.render(now);
    if (appeared) this.battery.replay();
  }

  private render(now = Date.now()): void {
    const { auto, manual } = this;
    const remaining = auto?.remaining ?? manual?.percent ?? null;
    this.usageValue.textContent = remaining === null ? "미확인" : percentText(remaining);
    this.battery.element.hidden = remaining === null;
    if (remaining !== null) this.battery.set(remaining);
    this.usageWarning.textContent = remaining === null ? "" : toneWarning(remaining);
    this.usageWarning.dataset.tone = batteryTone(remaining ?? 100);
    this.usageWarning.hidden = !this.usageWarning.textContent;
    this.usageButton.title = auto ? "사용량 자세히 보기" : "설정에서 직접 적기";
    if (auto) {
      const stale = now - auto.readAt > STALE_MS ? ` · ${formatMoment(auto.readAt, now)}에 읽음` : "";
      this.usageNote.textContent = resetPhrase(auto.resetsAt, auto.resetsLabel) + stale;
    } else {
      this.usageNote.textContent = manual ? `${formatMoment(manual.at)}에 직접 적음` : "눌러서 직접 적기";
    }
  }
}
