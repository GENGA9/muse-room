// @ts-nocheck
export interface ReplyWatchTiming {
  pollMs: number;
  lateAfterMs: number;
  latePollMs: number;
  giveUpAfterMs: number;
}

export interface PageSignals {
  isHidden(): boolean;
  hasLeft?(): boolean;
  listen(onReturn: () => void): () => void;
}

export type ReplyProgress = "quiet" | "progress" | "finished";

export interface ReplyWait {
  quietSince: number;
  saidLate: boolean;
}

export interface ReplyWatchJob<Answer> {
  readonly wait: ReplyWait;
  isStopped(): boolean;
  ask(): Promise<Answer>;
  take(answer: Answer, late: boolean): ReplyProgress;
  onLate(): void;
}

export interface ReplyWatcherOptions {
  timing: ReplyWatchTiming;
  now(): number;
  sleep(ms: number): Promise<void>;
  onContact(reached: boolean): void;
  page?: PageSignals;
}

type CheckOutcome = ReplyProgress | "unreachable" | "interrupted";

const REQUEST_LIMIT_MS = 20_000;
const FAILURES_TO_END_OVERDUE_WATCH = 12;

let pageLeft = false;

export const browserPage: PageSignals = {
  isHidden: () => typeof document !== "undefined" && document.hidden === true,
  hasLeft: () => pageLeft,
  listen(onReturn) {
    const page = typeof document !== "undefined" && typeof document.addEventListener === "function" ? document : null;
    const host = typeof window !== "undefined" && typeof window.addEventListener === "function" ? window : null;
    const onVisibility = () => {
      if (!document.hidden) onReturn();
    };
    const onLeave = () => {
      pageLeft = true;
    };
    const onComeBack = () => {
      pageLeft = false;
      onReturn();
    };
    page?.addEventListener("visibilitychange", onVisibility);
    host?.addEventListener("online", onReturn);
    host?.addEventListener("pagehide", onLeave);
    host?.addEventListener("pageshow", onComeBack);
    return () => {
      pageLeft = false;
      page?.removeEventListener("visibilitychange", onVisibility);
      host?.removeEventListener("online", onReturn);
      host?.removeEventListener("pagehide", onLeave);
      host?.removeEventListener("pageshow", onComeBack);
    };
  },
};

export function restartWait(wait: ReplyWait, quietSince: number): void {
  wait.quietSince = quietSince;
  wait.saidLate = false;
}

export async function withinRequestLimit<T>(request: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("서버가 답하지 않습니다.")), REQUEST_LIMIT_MS);
  });
  try {
    return await Promise.race([request, limit]);
  } finally {
    clearTimeout(timer);
  }
}

export class ReplyWatcher {
  private readonly page: PageSignals;
  private readonly sleepers = new Set<() => void>();
  private following = 0;
  private stopListening: (() => void) | null = null;

  constructor(private readonly options: ReplyWatcherOptions) {
    this.page = options.page ?? browserPage;
  }

  wake(): void {
    const sleepers = [...this.sleepers];
    this.sleepers.clear();
    for (const wakeUp of sleepers) wakeUp();
  }

  isLate(quietSince: number): boolean {
    return this.options.now() - quietSince >= this.options.timing.lateAfterMs;
  }

  async follow<Answer>(job: ReplyWatchJob<Answer>): Promise<void> {
    if (this.following++ === 0) this.stopListening = this.page.listen(() => this.wake());
    try {
      await this.checkUntilOver(job);
    } finally {
      if (--this.following === 0) {
        this.stopListening?.();
        this.stopListening = null;
      }
    }
  }

  private async checkUntilOver<Answer>(job: ReplyWatchJob<Answer>): Promise<void> {
    const { timing, now } = this.options;
    const { wait } = job;
    let failures = 0;
    let interrupted = false;
    while (!job.isStopped()) {
      if (!interrupted) await this.rest(this.isLate(wait.quietSince) ? timing.latePollMs : timing.pollMs);
      while (this.mustPause(wait) && !job.isStopped()) {
        failures = 0;
        await this.woken().promise;
      }
      if (job.isStopped()) return;
      const outcome = await this.check(job);
      if (outcome === "finished") return;
      interrupted = outcome === "interrupted";
      if (interrupted) continue;
      if (outcome === "progress") {
        restartWait(wait, now());
        failures = 0;
        continue;
      }
      failures = outcome === "unreachable" ? failures + 1 : 0;
      if (failures === 1) continue;
      if (this.isLate(wait.quietSince) && !wait.saidLate) {
        wait.saidLate = true;
        job.onLate();
      }
      const overdue = now() - wait.quietSince >= timing.giveUpAfterMs;
      if (overdue && (failures === 0 || failures >= FAILURES_TO_END_OVERDUE_WATCH)) return;
    }
  }

  private mustPause({ quietSince }: ReplyWait): boolean {
    return this.page.hasLeft?.() || (this.page.isHidden() && this.isLate(quietSince));
  }

  private async check<Answer>(job: ReplyWatchJob<Answer>): Promise<CheckOutcome> {
    const { onContact } = this.options;
    const wake = this.woken();
    const asked = withinRequestLimit(job.ask()).then(
      (answer) => (): CheckOutcome => {
        onContact(true);
        return job.isStopped() ? "finished" : job.take(answer, this.isLate(job.wait.quietSince));
      },
      () => (): CheckOutcome => {
        onContact(false);
        return "unreachable";
      },
    );
    const settle = await Promise.race([asked, wake.promise.then(() => (): CheckOutcome => "interrupted")]);
    wake.cancel();
    return settle();
  }

  private async rest(ms: number): Promise<void> {
    const wake = this.woken();
    await Promise.race([this.options.sleep(ms), wake.promise]);
    wake.cancel();
  }

  private woken(): { promise: Promise<void>; cancel: () => void } {
    let wakeUp = () => {};
    const promise = new Promise<void>((resolve) => {
      wakeUp = resolve;
    });
    this.sleepers.add(wakeUp);
    return { promise, cancel: () => this.sleepers.delete(wakeUp) };
  }
}
