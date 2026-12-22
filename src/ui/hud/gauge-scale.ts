/**
 * Speedometer and tachometer scales (pure, unit-tested; `Speedometer` draws them). Angles are in
 * degrees clockwise from 12 o'clock: a dial sweeps from 7:30 to 4:30 like a car's.
 */
export const GAUGE_START_DEG = -135;
export const GAUGE_SWEEP_DEG = 270;

/** Full-scale speeds a dial is printed with (km/h). */
const DIAL_STEPS: readonly number[] = [120, 140, 160, 180, 200, 220, 240, 260, 280, 300, 320, 340, 360];

/** Full-scale km/h for a vehicle with top speed `topKmh`: about 20 % headroom, on a printed step. */
export function dialMaxFor(topKmh: number): number {
  const want = topKmh * 1.2;
  for (const step of DIAL_STEPS) if (step >= want) return step;
  return DIAL_STEPS[DIAL_STEPS.length - 1];
}

export interface SpeedScale {
  readonly max: number;
  /** Long ticks every `major` km/h, short ticks every `minor`, numbers every `label`. */
  readonly major: number;
  readonly minor: number;
  readonly label: number;
}

/** Tick and number spacing for a dial of `max` km/h (numbers stay readable on a fast car's dial). */
export function speedScale(max: number): SpeedScale {
  return { max, major: 20, minor: max <= 160 ? 5 : 10, label: max <= 260 ? 20 : 40 };
}

export interface RevScale {
  /** Full scale (rpm), a whole thousand above the redline. */
  readonly max: number;
  /** Where the red zone starts, as a fraction of `max`. */
  readonly redFrom: number;
}

export function revScaleFor(redlineRpm: number): RevScale {
  const max = Math.max(4000, Math.ceil((redlineRpm * 1.1) / 1000) * 1000);
  return { max, redFrom: redlineRpm / max };
}

/** Needle angle for a fraction of full scale (pinned at the stops). */
export function gaugeAngle(fraction: number): number {
  return GAUGE_START_DEG + GAUGE_SWEEP_DEG * Math.min(1, Math.max(0, fraction));
}

/** Point on a dial of radius `r` at `deg` (centre at the origin, y down). */
export function dialPoint(r: number, deg: number): { x: number; y: number } {
  const a = (deg * Math.PI) / 180;
  return { x: r * Math.sin(a), y: -r * Math.cos(a) };
}

/**
 * A needle's inertia: moves `current` toward `target` with time constant `tau` (s); exact for
 * any frame time, so it reads the same at 30 and 144 fps.
 */
export function approach(current: number, target: number, dt: number, tau: number): number {
  return current + (target - current) * (1 - Math.exp(-dt / tau));
}

/** Seconds of the needle self-test sweep when the engine starts (up to full scale and back). */
export const IGNITION_SWEEP = 0.9;

/** The self-test sweep at `t` seconds after starting: 0 → 1 → 0, then 0. */
export function ignitionSweep(t: number): number {
  if (t <= 0 || t >= IGNITION_SWEEP) return 0;
  const half = IGNITION_SWEEP / 2;
  return t < half ? t / half : 1 - (t - half) / half;
}
