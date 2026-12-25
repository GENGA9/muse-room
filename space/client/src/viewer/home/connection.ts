// @ts-nocheck
export type ConnectionState = "checking" | "online" | "offline";

const FAILURES_BEFORE_OFFLINE = 3;

export class ConnectionWatch {
  private current: ConnectionState = "checking";
  private failures = 0;

  constructor(private readonly onChange: (state: ConnectionState, previous: ConnectionState) => void) {}

  get state(): ConnectionState {
    return this.current;
  }

  contact(reached: boolean): void {
    this.failures = reached ? 0 : this.failures + 1;
    if (reached) this.move("online");
    else if (this.failures >= FAILURES_BEFORE_OFFLINE) this.move("offline");
  }

  private move(state: ConnectionState): void {
    if (state === this.current) return;
    const previous = this.current;
    this.current = state;
    this.onChange(state, previous);
  }
}
