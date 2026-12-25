// @ts-nocheck
import { clamp } from "../math";
import type { Pose } from "../pose";
import type { AudioSettings } from "./settings";

export interface AudioReactiveInput {
  setLipSync(value: number): void;
  setBeat(value: number): void;
  setVoiceActive(active: boolean): void;
}

function unitValue(value: number): number {
  return Number.isFinite(value) ? clamp(value, 0, 1) : 0;
}

export class AudioReactiveState implements AudioReactiveInput {
  private lipSync = 0;
  private beat = 0;
  private voiceActive = false;

  constructor(private readonly size: Pick<AudioSettings, "beatHeadDegrees" | "beatBodyDegrees">) {}

  setLipSync(value: number): void {
    this.lipSync = unitValue(value);
  }

  setBeat(value: number): void {
    this.beat = unitValue(value);
  }

  setVoiceActive(active: boolean): void {
    this.voiceActive = active;
  }

  speechSignal(): { voiceActive: boolean; lipSync: number } {
    return { voiceActive: this.voiceActive, lipSync: this.lipSync };
  }

  applyBeat(pose: Pose): void {
    pose.add("ParamAngleY", -this.size.beatHeadDegrees * this.beat);
    pose.add("ParamBodyAngleY", -this.size.beatBodyDegrees * this.beat);
  }

  applyLipSync(pose: Pose): void {
    if (this.lipSync > 0) {
      pose.set("ParamMouthOpenY", Math.max(pose.get("ParamMouthOpenY"), this.lipSync));
    }
  }
}
