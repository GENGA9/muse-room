// @ts-nocheck
import { createElement } from "../desktop/dom";
import type { TrialResult } from "./video-trial";
import { ADDRESS_NAMES, ADDRESS_ROWS, compareAddresses, compareGreetings, describeTrial, GREETING_WAYS, type TrialDevice, verdictOf } from "./video-trial-report";
import { type TrialId, TRIALS } from "./video-trial-verdict";

function fillTable(table: HTMLTableElement, caption: string, heads: readonly string[], rows: readonly (readonly string[])[]): void {
  const row = (name: string, cells: HTMLElement[]) => {
    const line = createElement("tr");
    line.append(createElement("th", { scope: "row", textContent: name }), ...cells);
    return line;
  };
  table.replaceChildren(
    createElement("caption", { textContent: caption }),
    row("", heads.map((textContent) => createElement("th", { scope: "col", textContent }))),
    ...rows.map(([name, ...cells]) => row(name, cells.map((textContent) => createElement("td", { textContent })))),
  );
}

export class TrialBar {
  private readonly element = createElement("div", { className: "trial-bar" });
  private readonly text = createElement("span");

  constructor(
    private readonly parent: HTMLElement,
    onStop: () => void,
  ) {
    this.text.setAttribute("role", "status");
    const stop = createElement("button", { type: "button", textContent: "그만두기" });
    stop.addEventListener("click", onStop);
    this.element.append(this.text, stop);
  }

  show(stage: string): void {
    this.text.textContent = `영상 시험 · ${stage}`;
    if (!this.element.isConnected) this.parent.append(this.element);
  }

  hide(): void {
    this.element.remove();
  }
}

export interface TrialReportHost {
  available(): boolean;
  start(): string | null;
  device(): TrialDevice;
}

export class TrialReport {
  readonly element = createElement("div", { className: "trial-report" });
  private readonly note = createElement("p", { className: "hint" });
  private readonly verdict = createElement("p", { className: "trial-verdict" });
  private readonly addresses = createElement("table", { className: "trial-addresses", hidden: true });
  private readonly ways = createElement("table", { className: "trial-addresses", hidden: true });
  private readonly marks = createElement("div", { className: "trial-marks" });
  private readonly text = createElement("textarea", { readOnly: true, rows: 10, ariaLabel: "영상 시험 결과" });
  private readonly copyNote = createElement("span", { className: "hint" });
  private readonly outcome = createElement("div", { className: "trial-outcome", hidden: true });
  private readonly seen = new Set<TrialId>();
  private latest: { result: TrialResult; device: TrialDevice; before: string | null } | null = null;

  constructor(private readonly host: TrialReportHost) {
    const start = createElement("button", { type: "button", className: "secondary", textContent: "영상 시험" });
    start.addEventListener("click", () => (this.note.textContent = this.host.start() ?? ""));
    const about = createElement("p", { className: "hint", textContent: "약 1분 동안 인사 영상을 조건만 바꿔 틀어 보고 끊기는 원인을 찾습니다. 화면을 켜 두고 눈으로도 봐 주세요." });
    const copy = createElement("button", { type: "button", className: "secondary", textContent: "결과 복사" });
    copy.addEventListener("click", () => void this.copy());
    for (const line of [this.note, this.copyNote, this.verdict]) line.setAttribute("role", "status");
    const controls = createElement("div", { className: "trial-controls" });
    controls.append(copy, this.copyNote);
    this.outcome.append(this.verdict, this.ways, this.addresses, this.marks, controls, this.text);
    this.element.append(start, about, this.note, this.outcome);
    this.refresh();
  }

  refresh(): void {
    this.element.hidden = !this.host.available();
  }

  show(result: TrialResult, before: string | null): void {
    this.latest = { result, device: this.host.device(), before };
    this.seen.clear();
    this.copyNote.textContent = "";
    this.outcome.hidden = false;
    this.compare(result);
    this.listMarks(result);
    this.describe();
  }

  reveal(): void {
    this.outcome.scrollIntoView({ block: "start" });
  }

  private compare(result: TrialResult): void {
    const greetings = compareGreetings(result);
    this.ways.hidden = greetings === null;
    if (greetings) fillTable(this.ways, "실제 인사를 두 가지로 재생한 결과", GREETING_WAYS, greetings);
    else this.ways.replaceChildren();
    const pair = compareAddresses(result);
    this.addresses.hidden = pair === null;
    if (!pair) return this.addresses.replaceChildren();
    fillTable(
      this.addresses,
      "같은 영상을 두 가지로 재생한 결과('주소로 바로'는 비교용)",
      pair.map(({ id }) => `${TRIALS[id].mark}. ${ADDRESS_NAMES[id]}`),
      ADDRESS_ROWS.map(([name, read]) => [name, ...pair.map(read)]),
    );
  }

  private listMarks({ runs }: TrialResult): void {
    const shown = new Set(runs.map(({ id }) => id));
    const labels = (Object.keys(TRIALS) as TrialId[]).filter((id) => shown.has(id)).map((id) => {
      const label = createElement("label");
      const input = createElement("input", { type: "checkbox" });
      input.addEventListener("change", () => {
        if (input.checked) this.seen.add(id);
        else this.seen.delete(id);
        this.describe();
      });
      label.append(input, createElement("span", { textContent: `${TRIALS[id].mark}. ${TRIALS[id].name}` }));
      return label;
    });
    this.marks.hidden = labels.length === 0;
    this.marks.replaceChildren(createElement("p", { className: "hint", textContent: "눈으로 보기에 끊긴 조건이 있었다면 골라 주세요." }), ...labels);
  }

  private describe(): void {
    if (!this.latest) return;
    const { result, device, before } = this.latest;
    this.verdict.textContent = verdictOf(result, this.seen).text;
    this.text.value = describeTrial(result, this.seen, device, before);
  }

  private async copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.text.value);
      this.copyNote.textContent = "복사했습니다.";
    } catch {
      this.text.focus();
      this.text.select();
      this.copyNote.textContent = "선택한 글을 복사해 주세요.";
    }
  }
}
