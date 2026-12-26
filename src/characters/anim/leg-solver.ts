import { BONE_INDEX, DEFAULT_BODY, restOffsets, type BoneName } from '../rig/skeleton-def';
import { conjugateInto, multiplyInto, type Pose } from './pose';

const REST = restOffsets(DEFAULT_BODY);
const HIPS_Y = REST.hips[1];
const THIGH = -REST.lowerLegL[1];
const SHIN = -REST.footL[1];
const JOINT_X = REST.upperLegL[0];
const JOINT_Y = REST.upperLegL[1];
/** Heel and ball under the sole, seen from the ankle (m). */
const SOLE_DOWN = -0.08;
const HEEL = -0.05;
const BALL = 0.128;
const LEGS: readonly (readonly [upper: number, lower: number, foot: number, toes: number])[] = (
  [
    ['upperLegL', 'lowerLegL', 'footL', 'toesL'],
    ['upperLegR', 'lowerLegR', 'footR', 'toesR'],
  ] as BoneName[][]
).map((names) => {
  const [u, l, f, t] = names.map((name) => BONE_INDEX[name] * 4);
  return [u, l, f, t];
});
const HIPS = BONE_INDEX.hips * 4;
/** Within this distance of being straight (m) a leg stretches more and more slowly. */
const SOFT = 0.02;

const thigh = new Float32Array(4);
const shin = new Float32Array(4);
const sole = new Float32Array(4);
const twist = new Float32Array(4);
const inverse = new Float32Array(4);
const v = new Float64Array(3);

/** Where a leg is, in the axes of the body (m, the ground at 0): hip joint, ankle, heel, ball and the way the toes point. */
export interface LegState {
  jx: number;
  jy: number;
  jz: number;
  x: number;
  y: number;
  z: number;
  /** Radians, 0 = the way the body faces, + = to the left. */
  yaw: number;
  heelX: number;
  heelY: number;
  heelZ: number;
  ballX: number;
  ballY: number;
  ballZ: number;
}

export function emptyLeg(): LegState {
  return {
    ...{ jx: 0, jy: 0, jz: 0, x: 0, y: 0, z: 0, yaw: 0 },
    ...{ heelX: 0, heelY: 0, heelZ: 0, ballX: 0, ballY: 0, ballZ: 0 },
  };
}

/** Reads leg `side` (0 = left) of a pose; `scale` = height of the body relative to the reference. */
export function readLeg(pose: Pose, side: 0 | 1, scale: number, out: LegState): LegState {
  const [u, l, f] = LEGS[side];
  const { rot, hips } = pose;
  rotate(rot, HIPS, (side === 0 ? JOINT_X : -JOINT_X) * scale, JOINT_Y * scale, 0);
  out.jx = hips[0] + v[0];
  out.jy = HIPS_Y * scale + hips[1] + v[1];
  out.jz = hips[2] + v[2];
  multiplyInto(rot, HIPS, rot, u, thigh, 0);
  multiplyInto(thigh, 0, rot, l, shin, 0);
  multiplyInto(shin, 0, rot, f, sole, 0);
  rotate(thigh, 0, 0, -THIGH * scale, 0);
  out.x = out.jx + v[0];
  out.y = out.jy + v[1];
  out.z = out.jz + v[2];
  rotate(shin, 0, 0, -SHIN * scale, 0);
  out.x += v[0];
  out.y += v[1];
  out.z += v[2];
  rotate(sole, 0, 0, 0, 1);
  out.yaw = Math.atan2(v[0], v[2]);
  rotate(sole, 0, 0, SOLE_DOWN * scale, HEEL * scale);
  out.heelX = out.x + v[0];
  out.heelY = out.y + v[1];
  out.heelZ = out.z + v[2];
  rotate(sole, 0, 0, SOLE_DOWN * scale, BALL * scale);
  out.ballX = out.x + v[0];
  out.ballY = out.y + v[1];
  out.ballZ = out.z + v[2];
  return out;
}

/** How far down (m) the pelvis has to come for the leg to reach an ankle at (x, y, z); 0 if it does. */
export function shortfall(leg: LegState, x: number, y: number, z: number, scale: number): number {
  const reach = (THIGH + SHIN) * 0.998 * scale;
  const dx = x - leg.jx;
  const dz = z - leg.jz;
  const flat = reach * reach - dx * dx - dz * dz;
  return Math.max(0, leg.jy - y - Math.sqrt(Math.max(0, flat)));
}

/**
 * Puts the ankle of leg `side` at (x, y, z), or as near as it reaches, and turns the foot by `turn` (radians about the
 * vertical). The knee keeps its way of bending and turns along by half. The foot keeps its tilt, but for `raise`: the heel
 * comes up by that angle while the toes stay flat. `soft`: a foot in the air may fall short of its place a little, so that
 * the knee never snaps straight.
 */
export function placeAnkle(
  pose: Pose,
  side: 0 | 1,
  leg: LegState,
  x: number,
  y: number,
  z: number,
  turn: number,
  raise: number,
  soft: boolean,
  scale: number,
): void {
  const [u, l, f, t] = LEGS[side];
  const rot = pose.rot;
  // World rotations as they are.
  multiplyInto(rot, HIPS, rot, u, thigh, 0);
  multiplyInto(thigh, 0, rot, l, shin, 0);
  multiplyInto(shin, 0, rot, f, sole, 0);
  about(0, 1, 0, turn);
  multiplyInto(twist, 0, sole, 0, sole, 0);
  if (raise > 0) {
    about(1, 0, 0, raise);
    multiplyInto(sole, 0, twist, 0, sole, 0);
    about(1, 0, 0, -raise);
    multiplyInto(rot, t, twist, 0, rot, t);
  }
  // The knee: bent so far that the leg is as long as it has to be.
  const L1 = THIGH * scale;
  const L2 = SHIN * scale;
  const tx = x - leg.jx;
  const ty = y - leg.jy;
  const tz = z - leg.jz;
  let far = Math.sqrt(tx * tx + ty * ty + tz * tz);
  const ease = SOFT * scale;
  const firm = L1 + L2 - ease;
  if (soft && far > firm) far = firm + ease * (1 - Math.exp((firm - far) / ease));
  far = Math.min(far, (L1 + L2) * 0.9995);
  const cos = (far * far - L1 * L1 - L2 * L2) / (2 * L1 * L2);
  const bend = Math.acos(Math.max(-1, Math.min(1, cos)));
  rot[l] = Math.sin(bend / 2);
  rot[l + 1] = 0;
  rot[l + 2] = 0;
  rot[l + 3] = Math.cos(bend / 2);
  about(0, 1, 0, turn / 2);
  multiplyInto(twist, 0, thigh, 0, thigh, 0);
  // The leg as it would lie now, swung to where the ankle has to be.
  multiplyInto(thigh, 0, rot, l, shin, 0);
  rotate(thigh, 0, 0, -L1, 0);
  let ax = v[0];
  let ay = v[1];
  let az = v[2];
  rotate(shin, 0, 0, -L2, 0);
  ax += v[0];
  ay += v[1];
  az += v[2];
  between(ax, ay, az, tx, ty, tz);
  multiplyInto(twist, 0, thigh, 0, thigh, 0);
  conjugateInto(rot, HIPS, inverse, 0);
  multiplyInto(inverse, 0, thigh, 0, rot, u);
  // The foot stays as it was in the world, apart from its turn.
  multiplyInto(thigh, 0, rot, l, shin, 0);
  conjugateInto(shin, 0, inverse, 0);
  multiplyInto(inverse, 0, sole, 0, rot, f);
}

/** (x, y, z) turned by q[o…]. The next call overwrites what this one returned; so with the two below. */
export function rotate(q: Float32Array, o: number, x: number, y: number, z: number): Float64Array {
  const qx = q[o];
  const qy = q[o + 1];
  const qz = q[o + 2];
  const qw = q[o + 3];
  const cx = 2 * (qy * z - qz * y);
  const cy = 2 * (qz * x - qx * z);
  const cz = 2 * (qx * y - qy * x);
  v[0] = x + qw * cx + qy * cz - qz * cy;
  v[1] = y + qw * cy + qz * cx - qx * cz;
  v[2] = z + qw * cz + qx * cy - qy * cx;
  return v;
}

/** The turn by `angle` about an axis of length 1. */
export function about(x: number, y: number, z: number, angle: number): Float32Array {
  const s = Math.sin(angle / 2);
  twist[0] = x * s;
  twist[1] = y * s;
  twist[2] = z * s;
  twist[3] = Math.cos(angle / 2);
  return twist;
}

/** The shortest turn from direction a to direction b. */
export function between(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
): Float32Array {
  const k = Math.sqrt((ax * ax + ay * ay + az * az) * (bx * bx + by * by + bz * bz)) || 1;
  const x = ay * bz - az * by;
  const y = az * bx - ax * bz;
  const z = ax * by - ay * bx;
  const w = k + ax * bx + ay * by + az * bz;
  const len = Math.sqrt(x * x + y * y + z * z + w * w) || 1;
  twist[0] = x / len;
  twist[1] = y / len;
  twist[2] = z / len;
  twist[3] = w / len;
  return twist;
}
