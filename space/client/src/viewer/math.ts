// @ts-nocheck
export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function lerp(from: number, to: number, weight: number): number {
  return from + (to - from) * weight;
}

export function smoothstep(progress: number): number {
  const t = clamp(progress, 0, 1);
  return t * t * (3 - 2 * t);
}

export function approach(current: number, target: number, ratePerSecond: number, dt: number): number {
  return lerp(current, target, 1 - Math.exp(-ratePerSecond * dt));
}

export function stepToward(current: number, target: number, maxStep: number): number {
  return current + clamp(target - current, -maxStep, maxStep);
}

export function sampleCurve(keys: readonly (readonly [number, number])[], time: number): number {
  const next = keys.findIndex(([keyTime]) => keyTime > time);
  if (next === 0) return keys[0][1];
  if (next === -1) return keys[keys.length - 1][1];
  const [startTime, startValue] = keys[next - 1];
  const [endTime, endValue] = keys[next];
  return lerp(startValue, endValue, smoothstep((time - startTime) / (endTime - startTime)));
}

export class Spring {
  private static readonly STEP_SECONDS = 1 / 120;
  position = 0;
  private velocity = 0;

  constructor(
    private readonly angularFrequency: number,
    private readonly dampingRatio: number,
  ) {}

  update(target: number, dt: number): number {
    for (let remaining = dt; remaining > 0; remaining -= Spring.STEP_SECONDS) {
      const step = Math.min(remaining, Spring.STEP_SECONDS);
      const acceleration =
        this.angularFrequency ** 2 * (target - this.position) -
        2 * this.dampingRatio * this.angularFrequency * this.velocity;
      this.velocity += acceleration * step;
      this.position += this.velocity * step;
    }
    return this.position;
  }
}
