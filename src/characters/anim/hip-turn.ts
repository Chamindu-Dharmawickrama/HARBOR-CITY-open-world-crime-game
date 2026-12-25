import { DEG2RAD } from '../../core/math';
import { BONE_INDEX } from '../rig/skeleton-def';
import { multiplyInto, type Pose } from './pose';

/** How far the pelvis turns toward the way of travel (deg), by direction of travel (deg from straight ahead). */
const TURN: readonly (readonly [number, number])[] = [
  [0, 0],
  [45, 34],
  [90, 24],
  [135, -28],
  [180, 0],
];

/**
 * The turn of the pelvis (radians, + = to the left) of somebody moving toward `course` with the chest facing ahead: it
 * points along the way as far as the waist allows, backward with the back of the pelvis first.
 */
export function hipTurnFor(course: number): number {
  const a = Math.abs(course) / DEG2RAD;
  for (let i = 1; i < TURN.length; i++) {
    const [to, turn] = TURN[i];
    if (a > to && i < TURN.length - 1) continue;
    const [from, before] = TURN[i - 1];
    const deg = before + (turn - before) * Math.min(1, (a - from) / (to - from));
    return Math.sign(course) * deg * DEG2RAD;
  }
  return 0;
}

const parent = new Float32Array(4);
const twist = new Float32Array(4);

/**
 * Turns the pelvis with the legs by `angle` (radians, + = to the left) about the vertical and takes the turn out again above
 * the waist, half in the spine and half in the chest: what the chest, the arms and the head do stays as it was.
 */
export function turnHips(pose: Pose, angle: number): void {
  const { rot, hips } = pose;
  const h = BONE_INDEX.hips * 4;
  const s = BONE_INDEX.spine * 4;
  const c = BONE_INDEX.chest * 4;
  // World rotation of the spine before the turn (the parent of the chest).
  multiplyInto(rot, h, rot, s, parent, 0);
  untwist(parent, 0, angle / 2);
  multiplyInto(twist, 0, rot, c, rot, c);
  untwist(rot, h, angle / 2);
  multiplyInto(twist, 0, rot, s, rot, s);
  twist[0] = 0;
  twist[1] = Math.sin(angle / 2);
  twist[2] = 0;
  twist[3] = Math.cos(angle / 2);
  multiplyInto(twist, 0, rot, h, rot, h);
  // The pelvis sways across the way of travel.
  const x = hips[0];
  const z = hips[2];
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  hips[0] = x * cos + z * sin;
  hips[2] = z * cos - x * sin;
}

/** `twist` = a turn by −angle about the vertical, in the axes of a bone with world rotation q[o…]. */
function untwist(q: Float32Array, o: number, angle: number): void {
  const x = q[o];
  const y = q[o + 1];
  const z = q[o + 2];
  const w = q[o + 3];
  const sin = -Math.sin(angle / 2);
  // The vertical seen from the bone: the inverse rotation of (0, 1, 0).
  twist[0] = 2 * (x * y + w * z) * sin;
  twist[1] = (1 - 2 * (x * x + z * z)) * sin;
  twist[2] = 2 * (y * z - w * x) * sin;
  twist[3] = Math.cos(angle / 2);
}
