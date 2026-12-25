// @ts-nocheck
import type { ExpressionName } from "../expressions";
import type { MotionName } from "../motions";
import type { Cue } from "./schema";

const ONE_SHOT_REPLAY_LIMIT_SECONDS = 2;

const THINKING_POSE = {
  expression: "relieved",
  motion: "tilt",
  params: { ParamEyeLOpen: 0.85, ParamEyeROpen: 0.85, ParamEyeBallX: 0.7, ParamEyeBallY: 0.8, ParamMouthForm: 0 },
} as const;

export interface CuePerformer {
  setExpression(name: ExpressionName): void;
  overrides: {
    setCue(params: Readonly<Record<string, number>>, glasses: boolean | null): void;
    releaseCue(): void;
  };
  motions: {
    play(name: MotionName, seconds?: number): void;
    stop(name?: MotionName): void;
  };
}

export interface CueVoice {
  speak(audioUrl: string, cueId: string): Promise<void>;
  stopSpeech(): void;
}

export class CueDirector {
  lastCueId: string | null = null;
  voiceNote = "-";
  private expiry: number | undefined;
  private voiceCueId: string | null = null;
  private readonly spokenCueIds = new Set<string>();

  constructor(
    private readonly avatar: CuePerformer,
    private readonly voice: CueVoice,
  ) {}

  apply(cue: Cue, ageSeconds: number): Promise<void> | null {
    this.lastCueId = cue.id;
    if (cue.holdSec === null) {
      this.release();
      this.avatar.motions.stop();
      this.voice.stopSpeech();
      return null;
    }
    const indefinite = cue.holdSec === 0;
    const remaining = indefinite ? Infinity : cue.holdSec - ageSeconds;
    if (remaining <= 0) return null;

    this.clearExpiry();
    this.avatar.setExpression(cue.expression);
    this.avatar.overrides.setCue(cue.params, cue.glasses);

    if (cue.motion === "talk") this.avatar.motions.play("talk", remaining);
    else if (cue.motion && ageSeconds < ONE_SHOT_REPLAY_LIMIT_SECONDS) this.avatar.motions.play(cue.motion);
    else this.avatar.motions.stop();

    if (!indefinite) this.expiry = window.setTimeout(() => this.release(), remaining * 1000);
    return ageSeconds < ONE_SHOT_REPLAY_LIMIT_SECONDS ? this.speakOnce(cue) : null;
  }

  think(seconds: number): void {
    this.clearExpiry();
    this.avatar.setExpression(THINKING_POSE.expression);
    this.avatar.overrides.setCue(THINKING_POSE.params, null);
    this.avatar.motions.play(THINKING_POSE.motion);
    this.expiry = window.setTimeout(() => this.release(), seconds * 1000);
  }

  chooseExpression(name: ExpressionName): void {
    this.clearExpiry();
    this.avatar.overrides.releaseCue();
    this.avatar.setExpression(name);
  }

  chooseMotion(name: MotionName): void {
    this.avatar.motions.play(name);
  }

  private speakOnce({ id, audio }: Cue): Promise<void> | null {
    if (!audio || this.spokenCueIds.has(id)) return null;
    this.spokenCueIds.add(id);
    this.voiceCueId = id;
    const report = (note: string) => {
      if (this.voiceCueId === id) this.voiceNote = note;
    };
    report("재생 중");
    return this.voice.speak(audio, id).then(
      () => report("재생 끝"),
      (error: unknown) => {
        console.warn("cue audio failed", error);
        report(`재생 실패: ${error instanceof Error ? error.message : String(error)}`);
      },
    );
  }

  private release(): void {
    this.clearExpiry();
    this.avatar.setExpression("normal");
    this.avatar.overrides.releaseCue();
    this.avatar.motions.stop("talk");
  }

  private clearExpiry(): void {
    window.clearTimeout(this.expiry);
    this.expiry = undefined;
  }
}
