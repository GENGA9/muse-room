// @ts-nocheck
export interface BubbleView {
  show(text: string): void;
  hide(): void;
}

export interface SpokenLine {
  text: string | null;
  display?: string | null;
  holdSec: number | null;
}

export const shownLine = ({ text, display }: Pick<SpokenLine, "text" | "display">): string | null => display ?? text;

export class SpeechBubble {
  private turn = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private indefinite = false;
  private visible = false;

  constructor(private readonly view: BubbleView) {}

  get speaking(): boolean {
    return this.visible;
  }

  hear(spoken: SpokenLine, ageSeconds: number, voice: Promise<unknown> | null): void {
    const { holdSec } = spoken;
    if (holdSec === null) return this.dismiss();
    const line = shownLine(spoken);
    if (!line) {
      if (this.indefinite) this.dismiss();
      return;
    }
    const seconds = holdSec === 0 ? Infinity : holdSec - ageSeconds;
    if (seconds <= 0 && !voice) return;

    const turn = ++this.turn;
    clearTimeout(this.timer);
    this.indefinite = seconds === Infinity;
    this.visible = true;
    this.view.show(line);
    if (this.indefinite) return;

    let held = false;
    let voiced = voice === null;
    const dismissWhenDone = () => {
      if (turn === this.turn && held && voiced) this.dismiss();
    };
    this.timer = setTimeout(
      () => {
        held = true;
        dismissWhenDone();
      },
      Math.max(0, seconds) * 1000,
    );
    void voice?.finally(() => {
      voiced = true;
      dismissWhenDone();
    });
  }

  dismiss(): void {
    this.turn++;
    clearTimeout(this.timer);
    this.indefinite = false;
    this.visible = false;
    this.view.hide();
  }
}
