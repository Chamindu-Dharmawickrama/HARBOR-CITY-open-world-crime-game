import { BONE_INDEX } from '../rig/skeleton-def';
import type { Pose } from './pose';

/** Slumps a seated pose: someone dead at the wheel (shot, or drowned in a flooded cabin). */
export function slumpSeated(p: Pose): void {
  p.addEuler(BONE_INDEX.spine, 22, 0, 0);
  p.addEuler(BONE_INDEX.chest, 16, 0, 0);
  p.addEuler(BONE_INDEX.neck, 24, 0, 0);
  p.addEuler(BONE_INDEX.head, 18, 18, 0);
  p.addEuler(BONE_INDEX.upperArmL, 30, 0, 10);
  p.addEuler(BONE_INDEX.upperArmR, 30, 0, -10);
}
