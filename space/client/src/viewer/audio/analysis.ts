// @ts-nocheck
import { approach, clamp } from "../math";
import { type AudioSettings, BAND_NAMES, type BandValues } from "./settings";

export interface AnalysisFrame {
  levels: BandValues;
  occupancy: number;
  gateOpen: boolean;
  mouth: number;
  onset: boolean;
}

const CLOSED_MOUTH_EPSILON = 0.01;

function powerFromDecibels(decibels: number): number {
  return 10 ** (decibels / 10);
}

export class BandReader {
  private readonly decibels: Float32Array<ArrayBuffer>;
  private readonly bins: Record<keyof BandValues, [number, number]>;

  constructor(
    private readonly analyser: AnalyserNode,
    settings: AudioSettings,
  ) {
    this.decibels = new Float32Array(analyser.frequencyBinCount);
    const hertzPerBin = analyser.context.sampleRate / analyser.fftSize;
    const binRange = ([from, to]: [number, number]): [number, number] => [
      Math.max(0, Math.ceil(from / hertzPerBin)),
      Math.min(analyser.frequencyBinCount - 1, Math.floor(to / hertzPerBin)),
    ];
    this.bins = {
      low: binRange(settings.lowBandHz),
      voice: binRange(settings.voiceBandHz),
      high: binRange(settings.highBandHz),
    };
  }

  read(): BandValues {
    this.analyser.getFloatFrequencyData(this.decibels);
    const powers: BandValues = { low: 0, voice: 0, high: 0 };
    for (const band of BAND_NAMES) {
      const [first, last] = this.bins[band];
      for (let bin = first; bin <= last; bin++) powers[band] += powerFromDecibels(this.decibels[bin]);
    }
    return powers;
  }
}

class MovingAverage {
  value = 0;
  private seconds = 0;

  constructor(private readonly windowSeconds: number) {}

  add(sample: number, dt: number): void {
    this.seconds += dt;
    const weight = Math.max(dt / this.seconds, 1 - Math.exp(-dt / this.windowSeconds));
    this.value += (sample - this.value) * weight;
  }
}

class VoiceGate {
  open = false;
  private voicedSeconds = 0;
  private unvoicedSeconds = 0;

  constructor(private readonly settings: AudioSettings) {}

  update(voiced: boolean, dt: number): boolean {
    this.voicedSeconds = voiced ? this.voicedSeconds + dt : 0;
    this.unvoicedSeconds = voiced ? 0 : this.unvoicedSeconds + dt;
    if (voiced && this.voicedSeconds >= this.settings.voiceOpenSeconds) this.open = true;
    if (this.unvoicedSeconds >= this.settings.voiceCloseSeconds) this.open = false;
    return this.open;
  }
}

class OnsetDetector {
  private readonly baseline: MovingAverage;
  private previousPower = 0;
  private secondsSinceOnset = Infinity;
  private armed = true;

  constructor(private readonly settings: AudioSettings) {
    this.baseline = new MovingAverage(settings.beatAverageSeconds);
  }

  update(power: number, dt: number): boolean {
    const { silenceDb, referenceFloorDb, beatOnsetRatio, beatRearmRatio, beatMinIntervalSeconds } = this.settings;
    const ratio = power / Math.max(this.baseline.value, powerFromDecibels(referenceFloorDb));
    this.secondsSinceOnset += dt;
    if (ratio < beatRearmRatio) this.armed = true;
    const onset =
      this.armed &&
      power > powerFromDecibels(silenceDb) &&
      power > this.previousPower &&
      ratio >= beatOnsetRatio &&
      this.secondsSinceOnset >= beatMinIntervalSeconds;
    if (onset) {
      this.armed = false;
      this.secondsSinceOnset = 0;
    }
    this.previousPower = power;
    this.baseline.add(power, dt);
    return onset;
  }
}

export class SoundAnalysis {
  private readonly averages: Record<keyof BandValues, MovingAverage>;
  private readonly gate: VoiceGate;
  private readonly onsets: OnsetDetector;
  private mouth = 0;

  constructor(private readonly settings: AudioSettings) {
    const average = () => new MovingAverage(settings.levelAverageSeconds);
    this.averages = { low: average(), voice: average(), high: average() };
    this.gate = new VoiceGate(settings);
    this.onsets = new OnsetDetector(settings);
  }

  update(powers: BandValues, dt: number): AnalysisFrame {
    const silence = powerFromDecibels(this.settings.silenceDb);
    const floor = powerFromDecibels(this.settings.referenceFloorDb);
    const levels: BandValues = { low: 0, voice: 0, high: 0 };
    for (const band of BAND_NAMES) {
      if (powers[band] <= silence) continue;
      const average = this.averages[band];
      levels[band] = Math.sqrt(powers[band] / Math.max(average.value, floor));
      average.add(powers[band], dt);
    }

    const total = powers.low + powers.voice + powers.high;
    const voiceAudible = powers.voice > silence;
    const occupancy = voiceAudible ? powers.voice / total : 0;
    const gateOpen = this.gate.update(voiceAudible && occupancy >= this.settings.voiceOccupancyThreshold, dt);

    return {
      levels,
      occupancy,
      gateOpen,
      mouth: this.followMouth(gateOpen ? levels.voice : 0, dt),
      onset: this.onsets.update(powers.low, dt),
    };
  }

  private followMouth(voiceLevel: number, dt: number): number {
    const { mouthFloorLevel, mouthFullLevel, mouthAttackSeconds, mouthReleaseSeconds } = this.settings;
    const target = clamp((voiceLevel - mouthFloorLevel) / (mouthFullLevel - mouthFloorLevel), 0, 1);
    const seconds = target > this.mouth ? mouthAttackSeconds : mouthReleaseSeconds;
    this.mouth = approach(this.mouth, target, 1 / seconds, dt);
    if (target === 0 && this.mouth < CLOSED_MOUTH_EPSILON) this.mouth = 0;
    return this.mouth;
  }
}
