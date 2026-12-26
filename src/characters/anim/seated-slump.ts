import { clamp, smoothstep } from '../../core/math';
import { BONE_INDEX } from '../rig/skeleton-def';
import type { Pose } from './pose';

/** How long it takes to sink down, and to come up again (s). */
const SINKS = 0.3;
const RISES = 0.9;

/** Sinks a seated pose forward by `k` (0 … 1): somebody dazed, dead or drowned at the wheel. */
function slumpSeated(p: Pose, k: number): void {
  p.addEuler(BONE_INDEX.spine, 22 * k, 0, 0);
  p.addEuler(BONE_INDEX.chest, 16 * k, 0, 0);
  p.addEuler(BONE_INDEX.neck, 24 * k, 0, 0);
  p.addEuler(BONE_INDEX.head, 18 * k, 18 * k, 0);
  p.addEuler(BONE_INDEX.upperArmL, 30 * k, 0, 10 * k);
  p.addEuler(BONE_INDEX.upperArmR, 30 * k, 0, -10 * k);
}

/**
 * Brings a seated pose on: someone who has sunk `slumped` far (0 … 1) sinks further while they are `down`, else sits up
 * again. Returns how far they are now.
 */
export function slumpToward(slumped: number, down: boolean, dt: number, p: Pose): number {
  const now = clamp(slumped + (down ? dt / SINKS : -dt / RISES), 0, 1);
  if (now > 0) slumpSeated(p, smoothstep(0, 1, now));
  return now;
}
