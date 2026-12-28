// @ts-nocheck
import {
  LATE_AFTER_MS,
  pointsOfStroke,
  type CallRecord,
  type DrawingHost,
  type DrawingTask,
  type GuessRoute,
  type MusePicture,
  type RoomDrawing,
  type TaskKind,
  type UsageMark,
} from "./contract";

const POLL_MS = 700;
const SLOW_POLL_MS = 2_000;
const LOST_AFTER_READS = 2;

export interface CallFacts {
  taskId: string;
  kind: TaskKind;
  sequence: number;
  route?: GuessRoute;
}

export type CallState = "waiting" | "answered" | "failed" | "stopped";

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error)).slice(0, 300);

const pointCount = ({ strokes }: MusePicture): number => strokes.reduce((sum, stroke) => sum + pointsOfStroke(stroke).length / 2, 0);

export class MuseCall {
  state: CallState = "waiting";
  problem: string | null = null;
  task: DrawingTask | null = null;
  attempts = 1;
  private readonly startedAt: number;
  private askedAt: number;
  private endedAt: number | null = null;
  private expected = 1;
  private run = 0;
  private wasLate = false;
  private readonly before: UsageMark | null;
  private after: UsageMark | null = null;

  constructor(
    private readonly port: RoomDrawing,
    private readonly host: DrawingHost,
    readonly facts: CallFacts,
    private readonly begin: () => Promise<DrawingTask>,
    private readonly onChange: (call: MuseCall) => void,
  ) {
    this.startedAt = this.askedAt = host.now();
    this.before = host.usage();
    void this.follow(begin);
  }

  get late(): boolean {
    return this.state === "waiting" && this.host.now() - this.askedAt >= LATE_AFTER_MS;
  }

  get stuck(): boolean {
    return this.state === "failed" || this.late;
  }

  get waitedMs(): number {
    return (this.endedAt ?? this.host.now()) - this.startedAt;
  }

  again(): void {
    if (!this.stuck) return;
    this.attempts += 1;
    this.state = "waiting";
    this.problem = null;
    this.endedAt = null;
    this.askedAt = this.host.now();
    const known = this.task;
    this.expected = known ? known.attempt + 1 : 1;
    void this.follow(known ? () => this.port.askAgain({ taskId: this.facts.taskId, attempt: this.expected }) : this.begin);
    this.onChange(this);
  }

  stop(): void {
    if (this.state === "answered" || this.state === "stopped") return;
    this.wasLate = this.late;
    this.end("stopped");
    void this.port.cancel([this.facts.taskId]).catch(() => {});
  }

  record(): CallRecord {
    const { task } = this;
    const status = this.state === "answered" || this.state === "failed" ? this.state : this.wasLate || this.late ? "timeout" : "stopped";
    return {
      kind: this.facts.kind,
      route: task?.route ?? this.facts.route ?? "agent",
      sequence: this.facts.sequence,
      attempts: Math.min(9, this.attempts),
      status,
      ms: Math.max(0, Math.round(this.waitedMs)),
      openedMs: task?.openedAt != null && task.askedAt !== null ? Math.max(0, Math.round(task.openedAt - task.askedAt)) : null,
      answer: this.answerText(),
      problem: (this.problem ?? task?.problem ?? null)?.slice(0, 300) ?? null,
      usedBefore: this.before?.used ?? null,
      usedBeforeAt: this.before?.readAt ?? null,
      usedAfter: this.after?.used ?? null,
      usedAfterAt: this.after?.readAt ?? null,
    };
  }

  private answerText(): string {
    const { task } = this;
    if (task?.status !== "answered") return "";
    if (task.kind === "guess") return (task.guess ?? "").slice(0, 120);
    return `그림 ${task.pictures.length}장(획 ${task.pictures.map(({ strokes }) => strokes.length).join("·")}개, 점 ${task.pictures.map(pointCount).join("·")}개)`;
  }

  private async follow(ask: () => Promise<DrawingTask>): Promise<void> {
    const run = ++this.run;
    const current = () => run === this.run && this.state === "waiting";
    let refused: string | null = null;
    let lost = 0;
    void ask().then(
      (task) => {
        if (current()) this.take(task);
      },
      (error: unknown) => (refused = messageOf(error)),
    );
    while (current()) {
      await this.host.sleep(this.late ? SLOW_POLL_MS : POLL_MS);
      if (!current()) return;
      let task: DrawingTask;
      try {
        task = await this.port.read(this.facts.taskId);
      } catch {
        continue;
      }
      if (!current()) return;
      const isReached = task.status === "answered" || (task.status !== "missing" && task.attempt >= this.expected);
      if (isReached) this.take(task);
      else if (refused !== null && ++lost >= LOST_AFTER_READS) this.fail(refused);
    }
  }

  private take(task: DrawingTask): void {
    if (task.status === "missing") return;
    if (task.status !== "answered" && task.attempt < this.expected) return;
    this.task = task;
    if (task.status === "answered") this.end("answered");
    else if (task.status === "failed") this.fail(task.problem ?? "뮤즈가 답하지 못했어요.");
    else if (task.status === "closed") this.fail("이미 닫힌 부탁이에요.");
  }

  private fail(problem: string): void {
    this.problem = problem;
    this.end("failed");
  }

  private end(state: Exclude<CallState, "waiting">): void {
    this.state = state;
    this.endedAt = this.host.now();
    this.after = this.host.usage();
    this.onChange(this);
  }
}
