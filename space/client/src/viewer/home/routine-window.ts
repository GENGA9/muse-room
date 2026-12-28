// @ts-nocheck
import { createElement } from "../desktop/dom";
import type { RoomRoutine, RoomRoutines, RoutineRequest, RoutineState } from "./room-transport";
import "./routine-window.css";

const POLL_MS = 8_000;
const NO_ANSWER = "2분 안에 뮤즈의 답이 오지 않았어요.";
const READ_FAILED = "저장된 목록을 읽지 못했어요.";
const WRITE_FAILED = "부탁을 보냈는지 확인하지 못했어요.";
const dateTime = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short" });

function text(value: string, className = ""): HTMLParagraphElement {
  return createElement("p", { textContent: value, className });
}

function button(label: string, click: () => void, className = ""): HTMLButtonElement {
  const element = createElement("button", { type: "button", textContent: label, className });
  element.addEventListener("click", click);
  return element;
}

function pending(request: RoutineRequest): boolean {
  return request.status === "running" || request.status === "chat-running";
}

export class RoutineWindow {
  readonly element = createElement("div", { className: "routine-window" });
  private readonly checked = text("아직 확인하지 않았어요.", "routine-muted");
  private readonly live = createElement("p", { className: "routine-message", role: "status" });
  private readonly retry = button("저장 목록 다시 읽기", () => void this.load());
  private readonly refresh = button("새로 고침", () => void this.act("refresh", (source) => source.refresh()));
  private readonly list = createElement("ul", { className: "routine-list", ariaLabel: "등록된 루틴" });
  private readonly form = createElement("form", { className: "routine-form" });
  private readonly input = createElement("textarea", { rows: 2, maxLength: 400, placeholder: "매일 아침 8시에 날씨 알려 줘" });
  private readonly submit = createElement("button", { type: "submit", textContent: "추가 부탁", className: "routine-primary" });
  private readonly requests = createElement("section", { className: "routine-requests", ariaLabel: "루틴 부탁" });
  private state: RoutineState | null = null;
  private observedAt = 0;
  private opened = false;
  private readEpoch = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private operation: "refresh" | "add" | "remove" | "cancel" | null = null;
  private confirming: string | null = null;
  private removing: string | null = null;
  private readProblem = false;
  private writeProblem = false;
  private renderedList = "";
  private renderedRequests = "";
  private readonly onVisibility = () => {
    clearTimeout(this.timer);
    if (!document.hidden && this.state?.requests.some((request) => pending(request) || request.status === "awaiting-chat")) void this.load();
  };

  constructor(private readonly source?: RoomRoutines) {
    const header = createElement("div", { className: "routine-header" });
    const heading = createElement("div");
    heading.append(createElement("h3", { textContent: "뮤즈가 할 일" }), this.checked);
    header.append(heading, this.refresh);
    const label = createElement("label", { textContent: "어떤 루틴을 만들어 드릴까요?" });
    label.append(this.input);
    this.form.append(label, this.submit);
    this.form.addEventListener("submit", (event) => {
      event.preventDefault();
      const request = this.input.value.trim();
      if (!request) return;
      void this.act("add", (source) => source.add(request), () => {
        if (this.input.value.trim() === request) this.input.value = "";
      });
    });
    this.element.append(header, this.live, this.retry, this.list, this.form, this.requests);
    this.render();
  }

  open(): void {
    if (this.opened) return;
    this.opened = true;
    document.addEventListener("visibilitychange", this.onVisibility);
    if (!this.operation) void this.load();
  }

  close(): void {
    this.opened = false;
    document.removeEventListener("visibilitychange", this.onVisibility);
    this.readEpoch++;
    clearTimeout(this.timer);
    this.confirming = null;
    this.render();
  }

  private async load(): Promise<void> {
    if (!this.source || this.operation || !this.opened) return;
    clearTimeout(this.timer);
    const epoch = ++this.readEpoch;
    let reveal: number | undefined;
    try {
      const state = await this.source.read();
      if (epoch !== this.readEpoch) return;
      reveal = this.accept(state);
    } catch {
      if (epoch !== this.readEpoch) return;
      this.readProblem = true;
    }
    this.render();
    this.revealChat(reveal);
    this.schedule();
  }

  private async act(kind: NonNullable<RoutineWindow["operation"]>, run: (source: RoomRoutines) => Promise<RoutineState>, done?: () => void): Promise<void> {
    if (!this.source || this.operation || this.state?.available !== true) return;
    this.readEpoch++;
    clearTimeout(this.timer);
    this.operation = kind;
    this.writeProblem = false;
    this.render();
    let reveal: number | undefined;
    try {
      const state = await run(this.source);
      reveal = this.accept(state);
      if (state.available) done?.();
    } catch {
      this.writeProblem = true;
    } finally {
      this.operation = null;
      this.removing = null;
      this.render();
      this.revealChat(reveal);
      if (this.writeProblem) void this.load();
      else this.schedule();
    }
  }

  private accept(state: RoutineState): number | undefined {
    const before = this.state?.requests;
    this.state = state;
    this.observedAt = Date.now();
    this.readProblem = false;
    if (!before) return;
    return state.requests.find((request) => request.chatText !== null && !before.some((old) => old.id === request.id && old.chatText !== null))?.id;
  }

  private revealChat(id: number | undefined): void {
    if (this.opened && id !== undefined) this.requests.querySelector(`[data-routine-request="${id}"]`)?.scrollIntoView({ block: "nearest" });
  }

  private serverTime(): number {
    return this.state ? this.state.now + Math.max(0, Date.now() - this.observedAt) : Date.now();
  }

  private schedule(): void {
    if (!this.opened || document.hidden || !this.state) return;
    const now = this.serverTime();
    const requests = this.state.requests.filter((request) => request.status === "awaiting-chat" || (pending(request) && (!this.readProblem || (request.deadlineAt ?? 0) > now)));
    if (requests.length === 0) return;
    const deadlines = requests.flatMap((request) => request.deadlineAt === null ? [] : [Math.max(250, request.deadlineAt - now)]);
    this.timer = setTimeout(() => void this.load(), Math.min(POLL_MS, ...deadlines));
  }

  private render(): void {
    const state = this.state;
    const problem = this.readProblem ? READ_FAILED : this.writeProblem ? WRITE_FAILED : "";
    const records = (state?.requests ?? []).map((request): RoutineRequest =>
      this.readProblem && pending(request) && request.deadlineAt !== null && request.deadlineAt <= this.serverTime()
        ? { ...request, status: "failed", reason: NO_ANSWER }
        : request);
    const serverBusy = records.some(pending);
    const latestRefresh = records.find(({ kind }) => kind === "refresh");
    const available = state?.available === true;
    this.checked.textContent = state?.checkedAt != null ? `마지막 확인 ${dateTime.format(state.checkedAt)}` : "아직 확인하지 않았어요.";
    this.refresh.disabled = !available || this.operation !== null || serverBusy;
    this.submit.disabled = !available || this.operation !== null;
    this.input.disabled = !available;
    this.form.hidden = !available;
    this.retry.hidden = !this.readProblem;
    this.live.textContent = problem || (
      (this.operation === "refresh" || latestRefresh?.status === "running") ? "목록 확인을 부탁하는 중이에요." :
        latestRefresh?.status === "failed" ? `새로 고침 실패 · ${latestRefresh.reason ?? "목록을 확인하지 못했어요."}` :
          !this.source || state?.available === false ? "이 방에 루틴 저장소를 설치해 주세요." :
            state === null ? "저장된 목록을 읽는 중이에요." : ""
    );
    this.live.hidden = this.live.textContent === "";
    this.live.dataset.problem = String(Boolean(problem || latestRefresh?.status === "failed"));

    const listRecords = records.filter((request) => request.kind === "remove" && (pending(request) || request.status === "awaiting-chat"));
    const listKey = JSON.stringify([available, state?.routines, this.confirming, this.removing, this.operation, serverBusy, listRecords]);
    if (listKey !== this.renderedList) {
      this.renderedList = listKey;
      const routines = state?.routines ?? [];
      this.list.hidden = !available;
      this.list.replaceChildren(...(routines.length > 0 ? routines.map((routine) => this.routine(routine, listRecords, serverBusy)) : [
        createElement("li", { className: "routine-empty", textContent: "등록된 루틴이 없어요." }),
      ]));
    }

    const other = records.filter(({ kind, status }) => kind !== "refresh" && status !== "cancelled");
    const active = other.filter((request) => pending(request) || request.status === "awaiting-chat");
    const finished = other.filter((request) => !active.includes(request)).slice(0, 3);
    const visible = [...active, ...finished];
    const requestsKey = JSON.stringify([visible, this.operation]);
    if (requestsKey !== this.renderedRequests) {
      this.renderedRequests = requestsKey;
      this.requests.hidden = visible.length === 0;
      this.requests.replaceChildren(...visible.map((request) => this.request(request)));
    }
  }

  private routine(routine: RoomRoutine, removals: RoutineRequest[], serverBusy: boolean): HTMLLIElement {
    const item = createElement("li", { className: "routine-item" });
    const info = createElement("div", { className: "routine-info" });
    const title = createElement("strong", { textContent: routine.name });
    info.append(title);
    if (!routine.enabled) info.append(createElement("span", { className: "routine-off", textContent: "꺼짐" }));
    info.append(text(routine.schedule), text(`다음 실행 ${routine.nextRunAt === null ? "없음" : dateTime.format(new Date(routine.nextRunAt))}`, "routine-muted"));
    const removal = removals.find(({ targetId }) => targetId === routine.id);
    const actions = createElement("div", { className: "routine-row-actions" });
    if (this.removing === routine.id || (removal && pending(removal))) {
      actions.append(text("부탁하는 중", "routine-muted"));
    } else if (removal) {
      actions.append(text("채팅 대기", "routine-muted"));
    } else {
      const remove = button("지우기", () => {
        this.confirming = routine.id;
        this.render();
        this.list.querySelector<HTMLButtonElement>(".routine-keep")?.focus();
      });
      remove.ariaLabel = `${routine.name} 지우기`;
      remove.dataset.routineId = routine.id;
      remove.disabled = serverBusy || this.operation !== null;
      actions.append(remove);
    }
    item.append(info, actions);
    if (this.confirming === routine.id) {
      const confirmation = createElement("div", { className: "routine-confirm", role: "group", ariaLabel: "루틴 삭제 확인" });
      const controls = createElement("div", { className: "routine-controls" });
      const keep = button("취소", () => {
        this.confirming = null;
        this.render();
        Array.from(this.list.querySelectorAll<HTMLButtonElement>("button")).find(({ dataset }) => dataset.routineId === routine.id)?.focus();
      }, "routine-keep");
      const confirm = button("지워 주세요", () => {
        this.confirming = null;
        this.removing = routine.id;
        void this.act("remove", (source) => source.remove(routine.id));
      }, "routine-danger");
      confirm.disabled = serverBusy || this.operation !== null || removal !== undefined;
      controls.append(keep, confirm);
      confirmation.append(text(`‘${routine.name}’ 루틴을 지울까요?`), controls);
      item.append(confirmation);
    }
    return item;
  }

  private request(request: RoutineRequest): HTMLElement {
    const card = createElement("article", { className: "routine-request" });
    card.dataset.routineRequest = String(request.id);
    const status = request.status === "awaiting-chat" ? "채팅에 붙여 주세요" :
      pending(request) ? "부탁하는 중" : request.status === "succeeded" ? (request.kind === "add" ? "등록됨" : "지워짐") : "실패";
    card.append(createElement("h4", { textContent: status }));
    if (request.content) card.append(text(request.content));
    if (request.reason) card.append(text(`${request.status === "awaiting-chat" ? "실패 · " : ""}${request.reason}`, "routine-error"));
    if (request.chatText !== null) {
      const prompt = createElement("textarea", { readOnly: true, rows: 5, value: request.chatText, ariaLabel: "뮤즈 채팅에 붙일 문구" });
      const hint = createElement("span", { className: "routine-muted", role: "status" });
      const controls = createElement("div", { className: "routine-controls" });
      const cancel = button("부탁 취소", () => void this.act("cancel", (source) => source.cancel(request.id)));
      cancel.disabled = this.operation !== null;
      controls.append(button("복사", () => void this.copy(prompt, hint), "routine-primary"), cancel, hint);
      card.append(prompt, controls);
    }
    return card;
  }

  private async copy(prompt: HTMLTextAreaElement, hint: HTMLElement): Promise<void> {
    try {
      await navigator.clipboard.writeText(prompt.value);
      hint.textContent = "복사했어요.";
    } catch {
      prompt.focus();
      prompt.select();
      hint.textContent = "선택한 글을 복사해 주세요.";
    }
  }
}
