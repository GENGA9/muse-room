// @ts-nocheck
import { approach, clamp } from "../math";
import { type AnalysisFrame, BandReader, SoundAnalysis } from "./analysis";
import type { AudioSettings } from "./settings";
import type { AudioReactiveInput } from "./state";

export type SoundMode = "off" | "capture" | "speech";

export interface SoundStatus extends Omit<AnalysisFrame, "onset"> {
  mode: SoundMode;
  capturing: boolean;
  muted: boolean;
  unlocked: boolean;
  beat: number;
  beatCount: number;
}

export interface SpeechHandle {
  position(): number;
  stop(): void;
}

export interface PreparedSpeech {
  seconds: number;
  play(delaySeconds: number, offsetSeconds: number): SpeechHandle;
}

export interface EffectHandle {
  stop(fadeSeconds: number): void;
}

export interface PreparedEffect {
  seconds: number;
  play(): EffectHandle;
}

export interface RoomAudio {
  context(): AudioContext;
  volume(): number;
  speaking(): boolean;
  subscribe(listener: () => void): () => void;
}

export interface SpeechOptions {
  muted?: boolean;
  onStart?(): void;
}

const RESUME_TIMEOUT_MS = 1000;
const ATTACK_TIME_CONSTANTS = 3;

const SILENT_FRAME: AnalysisFrame = {
  levels: { low: 0, voice: 0, high: 0 },
  occupancy: 0,
  gateOpen: false,
  mouth: 0,
  onset: false,
};

class SoundChannel {
  readonly analyser: AnalyserNode;
  private readonly reader: BandReader;
  private readonly analysis: SoundAnalysis;

  constructor(context: AudioContext, settings: AudioSettings) {
    this.analyser = new AnalyserNode(context, {
      fftSize: settings.fftSize,
      smoothingTimeConstant: settings.smoothingTimeConstant,
    });
    this.reader = new BandReader(this.analyser, settings);
    this.analysis = new SoundAnalysis(settings);
  }

  update(dt: number): AnalysisFrame {
    return this.analysis.update(this.reader.read(), dt);
  }
}

interface Capture {
  stream: MediaStream;
  source: MediaStreamAudioSourceNode;
  channel: SoundChannel;
}

interface Speech {
  source: AudioBufferSourceNode;
  channel: SoundChannel;
  gain: GainNode;
  finish(): void;
}

function isRunning(context: AudioContext): boolean {
  return context.state === "running";
}

function stopTracks(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop();
}

export type AudioByteLoader = (audioUrl: string) => Promise<ArrayBuffer>;

async function readAudioBytes(audio: string | Blob, loadAudio?: AudioByteLoader): Promise<ArrayBuffer> {
  if (typeof audio !== "string") return audio.arrayBuffer();
  if (loadAudio) return loadAudio(audio);
  const response = await fetch(audio);
  if (!response.ok) throw new Error(`오디오를 받지 못했습니다: HTTP ${response.status}`);
  return response.arrayBuffer();
}

export class SoundReactor {
  private context: AudioContext | null = null;
  private speechOutput: GainNode | null = null;
  private volume = 1;
  private speechMuted = false;
  private capture: Capture | null = null;
  private captureStart: Promise<void> | null = null;
  private speech: Speech | null = null;
  private speechRequest = 0;
  private frame = SILENT_FRAME;
  private driving = false;
  private beat = 0;
  private secondsSinceOnset = Infinity;
  private beatCount = 0;
  private readonly voices = new Set<AudioBufferSourceNode>();
  private readonly audioListeners = new Set<() => void>();

  constructor(
    private readonly settings: AudioSettings,
    private readonly target: AudioReactiveInput,
    private readonly loadAudio?: AudioByteLoader,
  ) {}

  startCapture(): Promise<void> {
    if (this.capture) return Promise.resolve();
    this.captureStart ??= this.openCapture().finally(() => (this.captureStart = null));
    return this.captureStart;
  }

  stopCapture(): void {
    if (!this.capture) return;
    const { stream, source } = this.capture;
    this.capture = null;
    source.disconnect();
    stopTracks(stream);
  }

  watchLock(listener: (unlocked: boolean) => void): void {
    const context = this.audioContext();
    const notify = () => listener(isRunning(context));
    context.addEventListener("statechange", notify);
    notify();
  }

  unlock(): void {
    const context = this.audioContext();
    if (!isRunning(context)) void context.resume();
  }

  roomAudio(): RoomAudio {
    return {
      context: () => this.audioContext(),
      volume: () => this.volume,
      speaking: () => this.voices.size > 0 && !this.speechMuted && this.volume > 0,
      subscribe: (listener) => {
        this.audioListeners.add(listener);
        return () => this.audioListeners.delete(listener);
      },
    };
  }

  setVolume(volume: number): void {
    this.volume = clamp(volume, 0, 1);
    this.applyGain();
  }

  unmuteSpeech(): void {
    this.speechMuted = false;
    this.applyGain();
  }

  stopSpeech(): void {
    this.speechRequest++;
    this.endSpeech();
  }

  async measure(audio: string): Promise<number> {
    return (await this.audioContext().decodeAudioData(await readAudioBytes(audio, this.loadAudio))).duration;
  }

  async prepare(audio: string): Promise<PreparedSpeech> {
    const context = this.audioContext();
    const buffer = await context.decodeAudioData(await readAudioBytes(audio, this.loadAudio));
    return { seconds: buffer.duration, play: (delaySeconds, offsetSeconds) => this.playPrepared(buffer, delaySeconds, offsetSeconds) };
  }

  async prepareEffect(audio: string): Promise<PreparedEffect> {
    const context = this.audioContext();
    const buffer = await context.decodeAudioData(await readAudioBytes(audio, this.loadAudio));
    return { seconds: buffer.duration, play: () => this.playEffect(buffer) };
  }

  async speak(audio: string | Blob, { muted = false, onStart }: SpeechOptions = {}): Promise<void> {
    const request = ++this.speechRequest;
    const context = await this.runningContext();
    const buffer = await context.decodeAudioData(await readAudioBytes(audio, this.loadAudio));
    if (request !== this.speechRequest) return;
    this.endSpeech();
    this.speechMuted = muted;
    this.applyGain();

    const source = new AudioBufferSourceNode(context, { buffer });
    const channel = new SoundChannel(context, this.settings);
    const gain = new GainNode(context, { gain: 1 });
    source.connect(channel.analyser);
    source.connect(gain);
    gain.connect(this.speechDestination(context));

    await new Promise<void>((finish) => {
      const speech = { source, channel, gain, finish };
      this.speech = speech;
      source.onended = () => {
        this.voiceEnded(source);
        source.disconnect();
        gain.disconnect();
        channel.analyser.disconnect();
        if (this.speech === speech) {
          this.speech = null;
          finish();
        }
      };
      source.start();
      this.voiceStarted(source);
      onStart?.();
    });
  }

  update(dt: number): void {
    if (dt <= 0) return;
    const channel = this.speech?.channel ?? this.capture?.channel;
    if (!channel) {
      if (this.driving) this.rest();
      return;
    }
    this.driving = true;
    this.frame = channel.update(dt);
    this.followBeat(this.frame, dt);
    this.target.setLipSync(this.frame.mouth);
    this.target.setBeat(this.beat);
    this.target.setVoiceActive(this.speech !== null || this.frame.gateOpen);
  }

  status(): SoundStatus {
    const { levels, occupancy, gateOpen, mouth } = this.frame;
    return {
      mode: this.speech ? "speech" : this.capture ? "capture" : "off",
      capturing: this.capture !== null,
      muted: this.speech !== null && this.speechMuted,
      unlocked: this.context !== null && isRunning(this.context),
      levels: { ...levels },
      occupancy,
      gateOpen,
      mouth,
      beat: this.beat,
      beatCount: this.beatCount,
    };
  }

  private followBeat({ onset, gateOpen }: AnalysisFrame, dt: number): void {
    const { beatAttackSeconds, beatDecaySeconds, beatSpeechScale } = this.settings;
    this.secondsSinceOnset += dt;
    if (onset) {
      this.secondsSinceOnset = 0;
      this.beatCount++;
    }
    const rising = this.secondsSinceOnset < beatAttackSeconds;
    const peak = this.speech || gateOpen ? beatSpeechScale : 1;
    const rate = rising ? ATTACK_TIME_CONSTANTS / beatAttackSeconds : 1 / beatDecaySeconds;
    this.beat = approach(this.beat, rising ? peak : 0, rate, dt);
  }

  private rest(): void {
    this.driving = false;
    this.frame = SILENT_FRAME;
    this.beat = 0;
    this.secondsSinceOnset = Infinity;
    this.target.setLipSync(0);
    this.target.setBeat(0);
    this.target.setVoiceActive(false);
  }

  private endSpeech(): void {
    const speech = this.speech;
    if (!speech) return;
    this.speech = null;
    const now = this.audioContext().currentTime;
    speech.gain.gain.cancelScheduledValues(now);
    speech.gain.gain.setValueAtTime(speech.gain.gain.value, now);
    speech.gain.gain.linearRampToValueAtTime(0, now + 0.03);
    speech.source.stop(now + 0.03);
    this.voiceEnded(speech.source);
    speech.finish();
  }

  private async openCapture(): Promise<void> {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      throw new Error("이 브라우저는 화면/탭 소리 캡처를 지원하지 않습니다.");
    }
    const stream = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
    for (const track of stream.getVideoTracks()) {
      track.stop();
      stream.removeTrack(track);
    }
    const [audioTrack] = stream.getAudioTracks();
    if (!audioTrack) {
      throw new Error("소리가 함께 공유되지 않았습니다. 공유 창에서 '탭 오디오 공유'를 체크하고 다시 시작하세요.");
    }
    try {
      const context = await this.runningContext();
      const source = new MediaStreamAudioSourceNode(context, { mediaStream: stream });
      const channel = new SoundChannel(context, this.settings);
      source.connect(channel.analyser);
      this.capture = { stream, source, channel };
      audioTrack.addEventListener("ended", () => this.stopCapture());
    } catch (error) {
      stopTracks(stream);
      throw error;
    }
  }

  private playPrepared(buffer: AudioBuffer, delaySeconds: number, offsetSeconds: number): SpeechHandle {
    const context = this.audioContext();
    if (!this.speech) this.speechMuted = false;
    this.applyGain();
    const source = new AudioBufferSourceNode(context, { buffer });
    source.connect(this.speechDestination(context));
    const startAt = context.currentTime + delaySeconds;
    source.onended = () => this.voiceEnded(source);
    source.start(startAt, offsetSeconds);
    this.voiceStarted(source);
    return {
      position: () => context.currentTime - startAt + offsetSeconds,
      stop: () => {
        source.stop();
        source.disconnect();
        this.voiceEnded(source);
      },
    };
  }

  private playEffect(buffer: AudioBuffer): EffectHandle {
    const context = this.audioContext();
    if (!this.speech) this.speechMuted = false;
    this.applyGain();
    const source = new AudioBufferSourceNode(context, { buffer });
    const fade = new GainNode(context, { gain: 1 });
    source.connect(fade);
    fade.connect(this.speechDestination(context));
    source.onended = () => {
      source.disconnect();
      fade.disconnect();
    };
    source.start();
    return {
      stop: (fadeSeconds) => {
        const now = context.currentTime;
        fade.gain.setValueAtTime(1, now);
        fade.gain.linearRampToValueAtTime(0, now + fadeSeconds);
        source.stop(now + fadeSeconds);
      },
    };
  }

  private applyGain(): void {
    if (this.speechOutput) this.speechOutput.gain.value = this.speechMuted ? 0 : this.volume;
    this.tellAudioListeners();
  }

  private voiceStarted(source: AudioBufferSourceNode): void {
    this.voices.add(source);
    this.tellAudioListeners();
  }

  private voiceEnded(source: AudioBufferSourceNode): void {
    if (this.voices.delete(source)) this.tellAudioListeners();
  }

  private tellAudioListeners(): void {
    for (const listener of this.audioListeners) listener();
  }

  private speechDestination(context: AudioContext): GainNode {
    if (!this.speechOutput) {
      this.speechOutput = new GainNode(context, { gain: this.speechMuted ? 0 : this.volume });
      this.speechOutput.connect(context.destination);
    }
    return this.speechOutput;
  }

  private audioContext(): AudioContext {
    return (this.context ??= new AudioContext());
  }

  private async runningContext(): Promise<AudioContext> {
    const context = this.audioContext();
    if (!isRunning(context)) {
      await Promise.race([context.resume(), new Promise((resolve) => setTimeout(resolve, RESUME_TIMEOUT_MS))]);
      if (!isRunning(context)) {
        throw new Error("브라우저가 오디오 재생을 막았습니다. 화면을 한 번 클릭한 뒤 다시 시도하세요.");
      }
    }
    return context;
  }
}
