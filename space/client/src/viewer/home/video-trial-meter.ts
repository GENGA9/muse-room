// @ts-nocheck
import { secondsAhead } from "./buffer-gauge";

const SAMPLE_MS = 50;
const CLOCK_STOPPED_MS = 200;
const PICTURE_STOPPED_MS = 400;
const FIRST_PICTURE_LIMIT_MS = 2500;
const REWIND_LIMIT_MS = 1000;
const GIVES_NO_MORE_MS = 1500;
const LEAST_DATA_SECONDS = 0.1;
const HALF = 0.5;

export interface FillReading {
  seconds: number;
  ms: number;
  covered: boolean;
  stoppedByDevice: boolean;
}

export interface PlayReading {
  refused: string | null;
  covered: boolean;
  firstPictureMs: number | null;
  ms: number;
  drawn: number;
  dropped: number | null;
  expected: number;
  longestStillMs: number | null;
  clockStoppedMs: number;
  rate: number;
  leastAhead: number;
  starvedMs: number;
  chokedMs: number;
  screenRate: number | null;
}

export interface PlayOptions {
  ms: number;
  fps: number;
  covered: boolean;
  countsPictures: boolean;
  signal: AbortSignal;
}

export function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const stop = () => {
      window.clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, ms);
    signal.addEventListener("abort", stop, { once: true });
  });
}

function wakeUp(video: HTMLVideoElement): void {
  video.play().catch(() => {});
  video.pause();
}

export async function fillAhead(video: HTMLVideoElement, wanted: number, limitMs: number, signal: AbortSignal): Promise<FillReading> {
  const startedAt = performance.now();
  let reached = 0;
  let grewAt = startedAt;
  let woken = false;
  for (;;) {
    const now = performance.now();
    const ahead = secondsAhead(video);
    if (ahead > reached) [reached, grewAt] = [ahead, now];
    const goal = Number.isFinite(video.duration) ? Math.min(wanted, video.duration - video.currentTime - LEAST_DATA_SECONDS) : wanted;
    const covered = reached >= goal && video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA;
    const resting = video.networkState !== HTMLMediaElement.NETWORK_LOADING;
    const stoppedByDevice = !covered && reached > 0 && resting && now - grewAt >= GIVES_NO_MORE_MS;
    if (covered || stoppedByDevice || now - startedAt >= limitMs) return { seconds: reached, ms: grewAt - startedAt, covered, stoppedByDevice };
    if (resting && !woken && now - grewAt >= GIVES_NO_MORE_MS * HALF) {
      woken = true;
      wakeUp(video);
    }
    await pause(SAMPLE_MS, signal);
  }
}

async function rewindFully(video: HTMLVideoElement, signal: AbortSignal): Promise<void> {
  if (video.currentTime === 0) return;
  video.currentTime = 0;
  const until = performance.now() + REWIND_LIMIT_MS;
  do await pause(SAMPLE_MS, signal);
  while (video.seeking && performance.now() < until);
}

function countPictures(video: HTMLVideoElement): { drawn: number; dropped: number } | null {
  if (typeof video.getVideoPlaybackQuality !== "function") return null;
  const { totalVideoFrames, droppedVideoFrames } = video.getVideoPlaybackQuality();
  return { drawn: totalVideoFrames - droppedVideoFrames, dropped: droppedVideoFrames };
}

function followPictures(video: HTMLVideoElement, onPicture: () => void): (() => void) | null {
  if (typeof video.requestVideoFrameCallback !== "function") return null;
  let frame = 0;
  const follow = () => {
    frame = video.requestVideoFrameCallback(() => {
      onPicture();
      follow();
    });
  };
  follow();
  return () => video.cancelVideoFrameCallback(frame);
}

function countScreens(): () => number | null {
  if (typeof window.requestAnimationFrame !== "function") return () => null;
  let screens = 0;
  let frame = 0;
  const follow = () => {
    frame = window.requestAnimationFrame(() => {
      screens++;
      follow();
    });
  };
  follow();
  return () => {
    window.cancelAnimationFrame(frame);
    return screens;
  };
}

function lacksData(video: HTMLVideoElement): boolean {
  if (video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) return true;
  return secondsAhead(video) < LEAST_DATA_SECONDS && video.duration - video.currentTime > LEAST_DATA_SECONDS;
}

const refusedReading = (refused: string, covered: boolean): PlayReading => ({
  refused,
  covered,
  firstPictureMs: null,
  ms: 0,
  drawn: 0,
  dropped: null,
  expected: 0,
  longestStillMs: null,
  clockStoppedMs: 0,
  rate: 0,
  leastAhead: 0,
  starvedMs: 0,
  chokedMs: 0,
  screenRate: null,
});

export async function playFor(video: HTMLVideoElement, { ms, fps, covered, countsPictures, signal }: PlayOptions): Promise<PlayReading> {
  await rewindFully(video, signal);
  let told = 0;
  let toldAt: number | null = null;
  let longestStillMs = 0;
  const notePicture = () => {
    const now = performance.now();
    if (toldAt !== null) longestStillMs = Math.max(longestStillMs, now - toldAt);
    told++;
    toldAt = now;
  };
  const stopFollowing = countsPictures ? followPictures(video, notePicture) : null;
  try {
    const askedAt = performance.now();
    try {
      await video.play();
    } catch (error) {
      signal.throwIfAborted();
      return refusedReading(error instanceof Error ? error.name : "Error", covered);
    }
    signal.throwIfAborted();
    while (video.currentTime === 0 && told === 0 && performance.now() - askedAt < FIRST_PICTURE_LIMIT_MS) await pause(SAMPLE_MS, signal);
    const startedAt = performance.now();
    const appeared = video.currentTime > 0 || told > 0;
    const [before, toldBefore, from] = [countPictures(video), told, video.currentTime];
    const stopCounting = countScreens();
    toldAt = startedAt;
    longestStillMs = 0;
    let clockStoppedMs = 0;
    let starvedMs = 0;
    let chokedMs = 0;
    let leastAhead = secondsAhead(video);
    let seen = { time: from, at: startedAt, counted: startedAt };
    let sampledAt = startedAt;
    while (performance.now() - startedAt < ms && !video.ended) {
      await pause(SAMPLE_MS, signal);
      const now = performance.now();
      leastAhead = Math.min(leastAhead, secondsAhead(video));
      if (video.currentTime !== seen.time) seen = { time: video.currentTime, at: now, counted: now };
      const clockStopped = !video.ended && now - seen.at >= CLOCK_STOPPED_MS;
      if (clockStopped) {
        clockStoppedMs += now - seen.counted;
        seen.counted = now;
      }
      const pictureStopped = stopFollowing !== null && !video.ended && now - toldAt! >= PICTURE_STOPPED_MS;
      if (clockStopped || pictureStopped) {
        if (lacksData(video)) starvedMs += now - sampledAt;
        else chokedMs += now - sampledAt;
      }
      sampledAt = now;
    }
    const elapsed = performance.now() - startedAt;
    if (!video.ended) longestStillMs = Math.max(longestStillMs, performance.now() - toldAt!);
    const after = countPictures(video);
    const screens = stopCounting();
    const counted = before && after ? after.drawn - before.drawn : 0;
    return {
      refused: null,
      covered,
      firstPictureMs: appeared ? startedAt - askedAt : null,
      ms: elapsed,
      drawn: Math.max(counted, told - toldBefore),
      dropped: before && after ? after.dropped - before.dropped : null,
      expected: Math.round((elapsed / 1000) * fps),
      longestStillMs: stopFollowing ? longestStillMs : null,
      clockStoppedMs,
      rate: (video.currentTime - from) / (elapsed / 1000),
      leastAhead,
      starvedMs,
      chokedMs,
      screenRate: screens === null ? null : screens / (elapsed / 1000),
    };
  } finally {
    stopFollowing?.();
    video.pause();
  }
}
