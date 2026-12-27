// @ts-nocheck
import type { Segment, SessionView, Turn } from "../contract";
import { segmentKey } from "../controller";

export type PerformSegment = (session: SessionView, turn: Turn, segment: Segment) => void | Promise<void>;

export interface VoiceLineOptions {
  perform: PerformSegment | undefined;
  interrupt(): void;
  onChange(playingKey: string | null): void;
}

export interface VoiceLine {
  readonly playingKey: string | null;
  canPlay(turn: Turn, segment: Segment): boolean;
  playTurn(session: SessionView, turn: Turn): void;
  playSegment(session: SessionView, turn: Turn, segment: Segment): void;
  stop(): void;
  silence(): void;
}

export function createVoiceLine({ perform, interrupt, onChange }: VoiceLineOptions): VoiceLine {
  let run = 0;
  let playingKey: string | null = null;

  function show(key: string | null): void {
    if (playingKey === key) return;
    playingKey = key;
    onChange(key);
  }

  function silence(): void {
    run += 1;
    show(null);
  }

  function canPlay(turn: Turn, segment: Segment): boolean {
    return perform !== undefined && segment.hasVoice && turn.voiceKey !== null;
  }

  async function speak(session: SessionView, turn: Turn, segments: readonly Segment[]): Promise<void> {
    const mine = ++run;
    for (const segment of segments) {
      show(segmentKey(turn.id, segment.seq));
      try {
        await perform?.(session, turn, segment);
      } catch {
        if (mine === run) show(null);
      }
      if (mine !== run) return;
    }
    show(null);
  }

  function start(session: SessionView, turn: Turn, segments: readonly Segment[]): void {
    const audible = segments.filter((segment) => canPlay(turn, segment)).sort((a, b) => a.seq - b.seq);
    if (audible.length === 0) return;
    interrupt();
    silence();
    void speak(session, turn, audible);
  }

  return {
    get playingKey() {
      return playingKey;
    },
    canPlay,
    playTurn: (session, turn) => start(session, turn, turn.segments),
    playSegment: (session, turn, segment) => start(session, turn, [segment]),
    stop() {
      silence();
      interrupt();
    },
    silence,
  };
}
