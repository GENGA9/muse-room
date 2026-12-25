// @ts-nocheck
export type BandName = "low" | "voice" | "high";

export const BAND_NAMES: readonly BandName[] = ["low", "voice", "high"];

export type BandValues = Record<BandName, number>;

export interface AudioSettings {
  fftSize: number;
  smoothingTimeConstant: number;
  lowBandHz: [number, number];
  voiceBandHz: [number, number];
  highBandHz: [number, number];
  silenceDb: number;
  referenceFloorDb: number;
  levelAverageSeconds: number;
  voiceOccupancyThreshold: number;
  voiceOpenSeconds: number;
  voiceCloseSeconds: number;
  mouthFloorLevel: number;
  mouthFullLevel: number;
  mouthAttackSeconds: number;
  mouthReleaseSeconds: number;
  beatAverageSeconds: number;
  beatOnsetRatio: number;
  beatRearmRatio: number;
  beatMinIntervalSeconds: number;
  beatAttackSeconds: number;
  beatDecaySeconds: number;
  beatHeadDegrees: number;
  beatBodyDegrees: number;
  beatSpeechScale: number;
}

export const DEFAULT_AUDIO_SETTINGS: AudioSettings = {
  fftSize: 2048,
  smoothingTimeConstant: 0.35,
  lowBandHz: [40, 150],
  voiceBandHz: [200, 3500],
  highBandHz: [4000, 12000],
  silenceDb: -60,
  referenceFloorDb: -55,
  levelAverageSeconds: 2,
  voiceOccupancyThreshold: 0.38,
  voiceOpenSeconds: 0.06,
  voiceCloseSeconds: 0.45,
  mouthFloorLevel: 0.25,
  mouthFullLevel: 1.35,
  mouthAttackSeconds: 0.025,
  mouthReleaseSeconds: 0.09,
  beatAverageSeconds: 0.8,
  beatOnsetRatio: 1.8,
  beatRearmRatio: 1.3,
  beatMinIntervalSeconds: 0.25,
  beatAttackSeconds: 0.07,
  beatDecaySeconds: 0.12,
  beatHeadDegrees: 5,
  beatBodyDegrees: 2,
  beatSpeechScale: 0.1,
};
