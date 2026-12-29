// @ts-nocheck
import {
  AGENT_WAIT_MS,
  AUTO_ATTEMPTS,
  DIRECT_GUESS_MS,
  DIRECT_PICTURE_MS,
  MAX_ATTEMPTS,
  NO_INFERENCE_PROBLEMS,
  pointsOfStroke,
  type CallAttempt,
  type CallRecord,
  type DrawingHost,
  type DrawingTask,
  type GuessRoute,
  type MusePicture,
  type RoomDrawing,
  type TaskKind,
  type UsageMark,
} from "./contract";
import { KOREAN_TEXTS, type Texts } from "./texts";

const POLL_MS = 700;
const SLOW_POLL_MS = 2_000;
const LOST_AFTER_READS = 2;
const HOST_GRACE_MS = 1_000;

export interface CallFacts {
  taskId: string;
  kind: TaskKind;
  sequence: number;
  route: GuessRoute;
  singleAttempt?: boolean;
  limitMs?: number;
}

export type CallState = "waiting" | "answered" | "failed" | "stopped";

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error)).slice(0, 300);

const noInference: ReadonlySet<string> = new Set(Object.values(NO_INFERENCE_PROBLEMS));

const pointCount = ({ strokes }: MusePicture): number => strokes.reduce((sum, stroke) => sum + pointsOfStroke(stroke).length / 2, 0);

interface Stage {
  number: number;
  route: GuessRoute;
  startedAt: number;
  record?: CallAttempt;
}

export class MuseCall {
  state: CallState = "waiting";
  problem: string | null = null;
  task: DrawingTask | null = null;
  private readonly startedAt: number;
  private endedAt: number | null = null;
  private readonly before: UsageMark | null;
  private after: UsageMark | null = null;
  private readonly stages: Stage[] = [];
  private active!: Stage;
  private terminal: CallRecord["status"] = "stopped";

  constructor(
    private readonly port: RoomDrawing,
    private readonly host: DrawingHost,
    readonly facts: CallFacts,
    private readonly begin: (route: GuessRoute, attempt: number) => Promise<DrawingTask>,
    private readonly onChange: (call: MuseCall) => void,
  ) {
    this.startedAt = host.now();
    this.before = host.usage();
    this.start(facts.route);
  }

  private get texts(): Texts {
    return this.host.texts ?? KOREAN_TEXTS;
  }

  get attempts(): number {
    return this.stages.length;
  }

  get route(): GuessRoute {
    return this.active.route;
  }

  get canAskAgain(): boolean {
    return this.stuck && this.attempts < MAX_ATTEMPTS;
  }

  get stuck(): boolean {
    return this.state === "failed";
  }

  get waitedMs(): number {
    return (this.endedAt ?? this.host.now()) - this.startedAt;
  }

  again(): void {
    if (!this.stuck || this.attempts >= MAX_ATTEMPTS) return;
    this.start("agent");
    this.onChange(this);
  }

  stop(): void {
    if (!this.pending) return;
    if (this.state === "waiting") this.closeStage(this.active, "stopped", null);
    this.end("stopped", this.state === "failed" ? this.terminal : "stopped");
    void this.port.cancel([this.facts.taskId]).catch(() => {});
  }

  record(): CallRecord {
    const { task } = this;
    return {
      kind: this.facts.kind,
      route: this.state === "answered" ? (task?.route ?? this.route) : this.route,
      sequence: this.facts.sequence,
      attempts: this.attempts,
      stages: this.stages.flatMap((stage) => stage.record ?? []),
      status: this.terminal,
      ms: Math.max(0, Math.round(this.waitedMs)),
      openedMs: task?.openedAt != null && task.askedAt !== null ? Math.max(0, Math.round(task.openedAt - task.askedAt)) : null,
      answer: this.answerText(),
      problem: this.problem,
      usedBefore: this.before?.used ?? null,
      usedBeforeAt: this.before?.readAt ?? null,
      usedAfter: this.after?.used ?? null,
      usedAfterAt: this.after?.readAt ?? null,
    };
  }

  private get pending(): boolean {
    return this.state === "waiting" || this.state === "failed";
  }

  private answerText(): string {
    const { task } = this;
    if (task?.status !== "answered") return "";
    if (task.kind === "guess") return (task.guess ?? "").slice(0, 120);
    return this.texts.drewPictures(task.pictures.length, task.pictures.map(({ strokes }) => strokes.length).join("·"), task.pictures.map(pointCount).join("·"));
  }

  private start(route: GuessRoute): void {
    const stage = { number: this.attempts + 1, route, startedAt: this.host.now() };
    this.active = stage;
    this.stages.push(stage);
    this.state = "waiting";
    this.task = null;
    this.problem = null;
    this.endedAt = null;
    void this.follow(stage);
    const directLimit = this.facts.kind === "guess" ? DIRECT_GUESS_MS : DIRECT_PICTURE_MS;
    const limit = this.facts.limitMs ?? (route === "agent" ? AGENT_WAIT_MS : directLimit + HOST_GRACE_MS);
    void this.host.sleep(limit).then(() => {
      if (this.current(stage)) this.failed(stage, "timeout", this.texts.timedOut);
    });
  }

  private current(stage: Stage): boolean {
    return this.active === stage && this.state === "waiting";
  }

  private async ask(stage: Stage): Promise<DrawingTask> {
    const { route, number } = stage;
    if (number === 1) return this.begin(route, number);
    const task = await this.port.askAgain({ taskId: this.facts.taskId, attempt: number, route });
    if (task.status === "missing" && this.current(stage)) return this.begin(route, number);
    return task;
  }

  private async follow(stage: Stage): Promise<void> {
    const watching = () => this.active === stage && (this.state === "waiting" || (!this.facts.singleAttempt && this.state === "failed"));
    let refused: string | null = null;
    let lost = 0;
    void this.ask(stage).then(
      (task) => this.take(task, stage),
      (error: unknown) => (refused = messageOf(error)),
    );
    while (watching()) {
      await this.host.sleep(this.state === "failed" ? SLOW_POLL_MS : POLL_MS);
      if (!watching()) return;
      try {
        const task = await this.port.read(this.facts.taskId);
        this.take(task, stage);
        if (refused !== null && task.status === "missing" && ++lost >= LOST_AFTER_READS && this.current(stage)) {
          this.failed(stage, "failed", refused);
        }
      } catch {
        continue;
      }
    }
  }

  private take(task: DrawingTask, stage: Stage): void {
    if (!this.pending || task.status === "missing") return;
    if (task.status === "answered") {
      this.task = task;
      const winner = this.stages.find(({ number }) => number === task.attempt) ?? stage;
      if (winner !== this.active) {
        this.closeStage(this.active, "stopped", null);
      }
      this.closeStage(winner, "answered", null);
      this.problem = null;
      this.end("answered", "answered");
      return;
    }
    if (!this.current(stage) || task.attempt !== stage.number) return;
    this.task = task;
    if (task.status === "failed") {
      const problem = task.problem ?? this.texts.museDidNotAnswer;
      this.failed(stage, problem.startsWith("timeout:") ? "timeout" : "failed", problem);
    } else if (task.status === "closed") this.failed(stage, "failed", this.texts.alreadyClosed);
  }

  private closeStage(stage: Stage, status: CallAttempt["status"], problem: string | null): void {
    const ms = Math.max(0, Math.round(this.host.now() - stage.startedAt));
    if (stage.record) {
      if (status === "answered") stage.record.lateMs = ms;
      return;
    }
    stage.record = { attempt: stage.number, route: stage.route, status, ms, problem };
  }

  private failed(stage: Stage, status: "failed" | "timeout", problem: string): void {
    this.closeStage(stage, status, problem);
    if (!this.facts.singleAttempt && stage.route === "inference") {
      this.start(stage.number < AUTO_ATTEMPTS - 1 && !noInference.has(problem) ? "inference" : "agent");
      this.onChange(this);
      return;
    }
    this.problem = problem;
    this.end("failed", status);
  }

  private end(state: Exclude<CallState, "waiting">, terminal: CallRecord["status"]): void {
    this.state = state;
    this.terminal = terminal;
    if (state !== "stopped" || this.endedAt === null) this.endedAt = this.host.now();
    this.after = this.host.usage();
    this.onChange(this);
  }
}
