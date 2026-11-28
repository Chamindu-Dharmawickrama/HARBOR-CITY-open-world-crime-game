import { wrapAngle } from '../../core/math';
import type { CoverPoint } from './cover-points';

/** What a cover point is wanted for. */
export type CoverMode = 'hold' | 'flank' | 'retreat';

export interface CoverSearch {
  mode: CoverMode;
  /** The fighter (x, z) and the threat's position. */
  x: number;
  z: number;
  tx: number;
  tz: number;
  /** Preferred fighting distance (m). */
  range: number;
  /**
   * Bearing (rad, atan2(dx, dz) from the threat) to get away from when flanking: the side the
   * squad attacks from.
   */
  avoidBearing: number;
  /** Longest run to cover (m). */
  maxTravel: number;
}

export const COVER_SCORE = {
  /** Cover must face the threat at least this much (cos of the angle). */
  facing: 0.45,
  minThreatDistance: 4.5,
  /** Flank points want this much bearing change around the threat (rad). */
  flankAngle: 0.7,
} as const;

/** Bearing of (x, z) seen from (tx, tz) (atan2(dx, dz)). */
export function bearingFrom(tx: number, tz: number, x: number, z: number): number {
  return Math.atan2(x - tx, z - tz);
}

/** Score of one point (higher is better), or −Infinity when unusable for this search. */
export function scoreCover(p: CoverPoint, s: CoverSearch): number {
  const dx = s.tx - p.x;
  const dz = s.tz - p.z;
  const dT = Math.hypot(dx, dz);
  if (dT < COVER_SCORE.minThreatDistance) return -Infinity;
  // The obstacle must be between the spot and the threat.
  const facing = (p.nx * dx + p.nz * dz) / dT;
  if (facing < COVER_SCORE.facing) return -Infinity;
  const dS = Math.hypot(p.x - s.x, p.z - s.z);
  if (dS > s.maxTravel) return -Infinity;
  let score = facing * 0.6;
  const here = Math.hypot(s.x - s.tx, s.z - s.tz);
  switch (s.mode) {
    case 'hold':
      score -= Math.abs(dT - s.range) / Math.max(4, s.range);
      score -= dS / 14;
      if (!p.low) score += 0.1;
      break;
    case 'flank': {
      const turn = Math.abs(wrapAngle(bearingFrom(s.tx, s.tz, p.x, p.z) - s.avoidBearing));
      if (turn < COVER_SCORE.flankAngle) return -Infinity;
      if (dT > Math.max(here, s.range * 1.3)) return -Infinity;
      score += Math.min(turn, 1.6) * 1.6;
      score -= Math.abs(dT - s.range * 0.8) / Math.max(4, s.range);
      score -= dS / 30;
      break;
    }
    case 'retreat':
      if (dT < here + 6) return -Infinity;
      score += Math.min(2, (dT - here) / 10);
      score -= dS / 40;
      break;
  }
  return score;
}

/**
 * Indices of the `k` best points for a search, best first (unusable ones left out). `scratch`
 * holds the scores (resized as needed).
 */
export function rankCover(
  points: readonly CoverPoint[],
  s: CoverSearch,
  k: number,
  out: number[],
  scratch: number[],
): void {
  out.length = 0;
  scratch.length = points.length;
  for (let i = 0; i < points.length; i++) scratch[i] = scoreCover(points[i], s);
  for (let n = 0; n < k; n++) {
    let best = -1;
    let bestScore = -Infinity;
    for (let i = 0; i < points.length; i++) {
      if (scratch[i] > bestScore && !out.includes(i)) {
        bestScore = scratch[i];
        best = i;
      }
    }
    if (best < 0 || bestScore === -Infinity) break;
    out.push(best);
  }
}
