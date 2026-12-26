// @ts-nocheck
const RATE_WINDOW_MS = 3000;
const SHORTEST_RATE_WINDOW_MS = 400;

interface Reading {
  at: number;
  seconds: number;
}

export function tellsBuffer({ buffered }: HTMLVideoElement): boolean {
  return buffered.length > 0;
}

export function secondsAhead({ buffered, currentTime }: HTMLVideoElement, slack = 0.1): number {
  for (let range = 0; range < buffered.length; range++) {
    if (buffered.start(range) <= currentTime + slack && buffered.end(range) >= currentTime) return buffered.end(range) - currentTime;
  }
  return 0;
}

export class BufferGauge {
  private readonly readings = new Map<HTMLVideoElement, Reading[]>();
  private readonly grownAt = new Map<HTMLVideoElement, number>();

  note(video: HTMLVideoElement): boolean {
    const at = performance.now();
    const reached = video.currentTime + secondsAhead(video);
    const known = this.readings.get(video) ?? [];
    const grew = known.length === 0 || reached > known[known.length - 1].seconds;
    const recent = known.filter((reading) => at - reading.at <= RATE_WINDOW_MS && reading.seconds <= reached);
    this.readings.set(video, [...recent, { at, seconds: reached }]);
    if (grew) this.grownAt.set(video, at);
    return grew;
  }

  secondsPerSecond(video: HTMLVideoElement): number | null {
    const readings = this.readings.get(video) ?? [];
    if (readings.length < 2) return null;
    const [first, last] = [readings[0], readings[readings.length - 1]];
    const span = last.at - first.at;
    return span < SHORTEST_RATE_WINDOW_MS ? null : ((last.seconds - first.seconds) * 1000) / span;
  }

  msSinceGrowth(video: HTMLVideoElement): number {
    return performance.now() - (this.grownAt.get(video) ?? performance.now());
  }

  forget(video: HTMLVideoElement): void {
    this.readings.delete(video);
    this.grownAt.delete(video);
  }
}
