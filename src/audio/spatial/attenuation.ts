import { SPEED_OF_SOUND } from './doppler';

/**
 * Distance behaviour of positional sounds. The PannerNode only pans (rolloff 0); level, air
 * absorption and occlusion are computed here, so the voice limiter knows how audible a voice is.
 */
export const ATTENUATION = {
  /** Full level within this distance (m). */
  refDistance: 4,
  /** Inverse-distance rolloff beyond the reference distance. */
  rolloff: 1,
  /** Air absorption: the low-pass cutoff falls from `nearCutoff` toward `farCutoff` over `absorptionDistance`. */
  nearCutoff: 20000,
  farCutoff: 1800,
  absorptionDistance: 700,
  /** Sources closer than this are never occluded (sound bends around a corner). */
  occlusionMinDistance: 7,
  /** Fully blocked: cutoff and level. */
  occludedCutoff: 700,
  occludedGain: 0.42,
} as const;

/** Inverse-distance gain (1 within `refDistance`, 0 beyond `maxDistance`, faded over its last 15 %). */
export function distanceGain(
  distance: number,
  maxDistance: number,
  refDistance: number = ATTENUATION.refDistance,
): number {
  if (distance >= maxDistance) return 0;
  const d = Math.max(distance, refDistance);
  const inverse = refDistance / (refDistance + ATTENUATION.rolloff * (d - refDistance));
  const fadeStart = maxDistance * 0.85;
  const fade = distance <= fadeStart ? 1 : 1 - (distance - fadeStart) / (maxDistance - fadeStart);
  return inverse * fade;
}

/** Low-pass cutoff (Hz) for air absorption over `distance` (log-interpolated). */
export function airAbsorptionCutoff(distance: number): number {
  const t = Math.min(1, Math.max(0, distance / ATTENUATION.absorptionDistance));
  return ATTENUATION.nearCutoff * Math.pow(ATTENUATION.farCutoff / ATTENUATION.nearCutoff, Math.sqrt(t));
}

/** Seconds for sound to travel `distance` metres. */
export function propagationDelay(distance: number): number {
  return Math.max(0, distance) / SPEED_OF_SOUND;
}

export interface OcclusionTarget {
  /** Low-pass cutoff (Hz) from occlusion alone. */
  cutoff: number;
  /** Level factor from occlusion alone. */
  gain: number;
}

/**
 * Whether a ray test is worth doing: near sources diffract around corners, and sources beyond
 * their audible range need no test.
 */
export function needsOcclusionTest(distance: number, maxDistance: number): boolean {
  return distance > ATTENUATION.occlusionMinDistance && distance < maxDistance;
}

/**
 * Occlusion decision: `blocked` is 0..1 (the smoothed share of recent listener→source rays that
 * hit a building). Interpolates cutoff (log) and level from open to fully blocked.
 */
export function occlusionTarget(blocked: number, out: OcclusionTarget): OcclusionTarget {
  const b = Math.min(1, Math.max(0, blocked));
  out.cutoff = ATTENUATION.nearCutoff * Math.pow(ATTENUATION.occludedCutoff / ATTENUATION.nearCutoff, b);
  out.gain = 1 + (ATTENUATION.occludedGain - 1) * b;
  return out;
}

/**
 * Reverb send for a distant sound: far sounds are mostly reflections (0.15 close → `max` at
 * `range` m and beyond).
 */
export function distanceWet(distance: number, range: number, max = 0.85): number {
  const t = Math.min(1, Math.max(0, distance / range));
  return 0.15 + (max - 0.15) * t;
}

/** Exponential approach of `current` toward `target` with time constant `tau` seconds. */
export function approach(current: number, target: number, tau: number, dt: number): number {
  if (tau <= 0) return target;
  return target + (current - target) * Math.exp(-dt / tau);
}
