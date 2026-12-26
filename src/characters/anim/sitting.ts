import { clamp, lerp } from '../../core/math';
import { BONE_INDEX, HIPS_HEIGHT, restOffsets, DEFAULT_BODY } from '../rig/skeleton-def';
import { about, between, emptyLeg, placeAnkle, readLeg, rotate } from './leg-solver';
import { conjugateInto, multiplyInto, type Pose } from './pose';

/** The room somebody has on a seat, from their root on the floor below it (m, the axes of the body). */
export interface SeatRoom {
  /** Height of the pelvis, however tall they are. */
  readonly hips: number;
  /** How far the backrest leans back, over that of an ordinary seat (rad). */
  readonly lean: number;
  /** Underside of the roof. */
  readonly roof: number;
  /** The ankles are this far ahead of the pelvis, if the legs are long enough. */
  readonly legs: number;
  /** Middle of the steering wheel in their hands; null: they lie on the thighs. */
  readonly wheel: { readonly y: number; readonly z: number } | null;
}

/** What `sitDrive` and `sitPassenger` are drawn for: pelvis, steering wheel and a foot on a pedal (deg). */
export const USUAL_SEAT = { hips: 0.32, wheel: { y: 0.6, z: 0.4 }, legs: 0.78, toesUp: 18 } as const;

const SIT = {
  /** Crown of the head above its bone with short hair (reference body), and air above it (m). */
  crown: 0.235,
  air: 0.025,
  /** To fit under a roof they lean back by this much at most (rad), then sink this much deeper (m). */
  lean: 0.5,
  sink: 0.06,
  /** The legs are never quite straight (share of their length). */
  stretch: 0.93,
  /** Feet stand flat this close to the pelvis (m). */
  flat: 0.45,
  /** A hand on the thigh: this far from hip to knee, and this high above the bone (m). */
  onThigh: 0.62,
  handUp: 0.1,
} as const;

const REST = restOffsets(DEFAULT_BODY);
const UPPER_ARM = -REST.lowerArmL[1];
const FOREARM = -REST.handL[1];
const LEG = -REST.lowerLegL[1] - REST.footL[1];
const DEGREE = Math.PI / 180;

const HIPS = BONE_INDEX.hips * 4;
const SPINE = BONE_INDEX.spine * 4;
const CHEST = BONE_INDEX.chest * 4;
const NECK = BONE_INDEX.neck * 4;
const HEAD = BONE_INDEX.head * 4;
const LIMBS = [
  { clavicle: 'clavicleL', upper: 'upperArmL', lower: 'lowerArmL', thigh: 'upperLegL', foot: 'footL' },
  { clavicle: 'clavicleR', upper: 'upperArmR', lower: 'lowerArmR', thigh: 'upperLegR', foot: 'footR' },
] as const;

const trunk = new Float32Array(4);
const neck = new Float32Array(4);
const joint = new Float32Array(4);
const upper = new Float32Array(4);
const inverse = new Float32Array(4);
const lean = new Float32Array(4);
const spineAt = new Float64Array(3);
const neckAt = new Float64Array(3);
const shoulder = new Float64Array(3);
const hands = [new Float64Array(3), new Float64Array(3)] as const;
const leg = emptyLeg();

/**
 * Fits a seated pose to the seat: the pelvis at its height, the feet on the floor, the head under the roof (they lean
 * back, or sink deeper), the hands on the steering wheel or on the thighs. `scale` = height of the body relative to the
 * reference; `weight` 0 … 1 = how far they have sat down.
 */
export function sitIn(pose: Pose, scale: number, room: SeatRoom, weight: number): void {
  if (weight <= 0) return;
  const { rot, hips } = pose;
  const { wheel } = room;
  if (wheel)
    for (const side of [0, 1] as const) {
      // Everybody holds the wheel where the reference body does.
      const at = hands[side];
      findShoulder(pose, side, scale);
      multiplyInto(joint, 0, rot, BONE_INDEX[LIMBS[side].upper] * 4, upper, 0);
      add(shoulder, rotate(upper, 0, 0, -UPPER_ARM * scale, 0), at);
      multiplyInto(upper, 0, rot, BONE_INDEX[LIMBS[side].lower] * 4, upper, 0);
      add(at, rotate(upper, 0, 0, -FOREARM * scale, 0), at);
      at[0] /= scale;
      at[1] = at[1] / scale + wheel.y - USUAL_SEAT.wheel.y;
      at[2] = at[2] / scale + wheel.z - USUAL_SEAT.wheel.z;
    }
  hips[1] = lerp(hips[1], room.hips - HIPS_HEIGHT * scale, weight);
  fitUnderRoof(pose, scale, room, weight);
  for (const side of [0, 1] as const) {
    placeFoot(pose, side, scale, room, weight);
    if (!wheel) handOnThigh(pose, side, scale);
    reachFor(pose, side, scale, weight);
  }
}

/** Leans the trunk back until the head is under the roof; the head stays upright. */
function fitUnderRoof(pose: Pose, scale: number, room: SeatRoom, weight: number): void {
  const { rot, hips } = pose;
  spineAt.set(rotate(rot, HIPS, 0, REST.spine[1] * scale, 0));
  multiplyInto(rot, HIPS, rot, SPINE, trunk, 0);
  neckAt.set(rotate(trunk, 0, 0, REST.chest[1] * scale, 0));
  multiplyInto(trunk, 0, rot, CHEST, trunk, 0);
  add(neckAt, rotate(trunk, 0, 0, REST.neck[1] * scale, 0), neckAt);
  multiplyInto(trunk, 0, rot, NECK, neck, 0);
  let head = rotate(neck, 0, 0, REST.head[1] * scale, 0)[1];
  multiplyInto(neck, 0, rot, HEAD, neck, 0);
  head += rotate(neck, 0, 0, SIT.crown * scale, 0)[1];
  // From the joint of the spine up to the neck, leaning: length · cos(angle).
  const long = Math.sqrt(neckAt[1] * neckAt[1] + neckAt[2] * neckAt[2]);
  const now = Math.atan2(-neckAt[2], neckAt[1]);
  const free = room.roof - SIT.air - HIPS_HEIGHT * scale - hips[1] - spineAt[1] - head;
  const needed = Math.acos(clamp(free / long, 0, 1)) - now;
  const by = Math.min(Math.max(needed, room.lean), SIT.lean) * weight;
  hips[1] -= clamp(long * Math.cos(now + by) - free, 0, SIT.sink) * weight;
  if (by <= 0) return;
  lean.set(about(1, 0, 0, -by));
  multiplyInto(lean, 0, rot, SPINE, rot, SPINE);
  // The neck as it was in the world.
  multiplyInto(trunk, 0, rot, NECK, neck, 0);
  multiplyInto(lean, 0, trunk, 0, trunk, 0);
  conjugateInto(trunk, 0, inverse, 0);
  multiplyInto(inverse, 0, neck, 0, rot, NECK);
}

/** The heel on the floor, ahead of the pelvis. */
function placeFoot(pose: Pose, side: 0 | 1, scale: number, room: SeatRoom, weight: number): void {
  const { rot } = pose;
  const foot = BONE_INDEX[LIMBS[side].foot] * 4;
  const flat = 1 - clamp((room.legs - SIT.flat) / (USUAL_SEAT.legs - SIT.flat), 0, 1);
  if (flat > 0)
    multiplyInto(about(1, 0, 0, USUAL_SEAT.toesUp * DEGREE * flat * weight), 0, rot, foot, rot, foot);
  readLeg(pose, side, scale, leg);
  const y = leg.y - Math.min(leg.heelY, leg.ballY);
  const drop = leg.jy - y;
  const reach = LEG * SIT.stretch * scale;
  const far = Math.min(room.legs, Math.sqrt(Math.max(0, reach * reach - drop * drop)));
  const z = pose.hips[2] + far;
  placeAnkle(pose, side, leg, leg.x, lerp(leg.y, y, weight), lerp(leg.z, z, weight), 0, 0, false, scale);
}

function handOnThigh(pose: Pose, side: 0 | 1, scale: number): void {
  readLeg(pose, side, scale, leg);
  multiplyInto(pose.rot, HIPS, pose.rot, BONE_INDEX[LIMBS[side].thigh] * 4, upper, 0);
  const to = rotate(upper, 0, 0, REST.lowerLegL[1] * SIT.onThigh * scale, 0);
  const at = hands[side];
  at[0] = leg.jx + to[0];
  at[1] = leg.jy + to[1] + SIT.handUp;
  at[2] = leg.jz + to[2];
}

/** Bends the arm so that the wrist is at its place, or as near as it reaches. */
function reachFor(pose: Pose, side: 0 | 1, scale: number, weight: number): void {
  const { rot } = pose;
  const u = BONE_INDEX[LIMBS[side].upper] * 4;
  const l = BONE_INDEX[LIMBS[side].lower] * 4;
  const a = UPPER_ARM * scale;
  const b = FOREARM * scale;
  findShoulder(pose, side, scale);
  multiplyInto(joint, 0, rot, u, upper, 0);
  // Where the wrist is now, and on the way from there to its place.
  multiplyInto(upper, 0, rot, l, neck, 0);
  const at = hands[side];
  neckAt.set(rotate(upper, 0, 0, -a, 0));
  add(neckAt, rotate(neck, 0, 0, -b, 0), neckAt);
  const x = lerp(neckAt[0], at[0] - shoulder[0], weight);
  const y = lerp(neckAt[1], at[1] - shoulder[1], weight);
  const z = lerp(neckAt[2], at[2] - shoulder[2], weight);
  const far = Math.min(Math.sqrt(x * x + y * y + z * z), (a + b) * 0.995);
  const bend = Math.acos(clamp((far * far - a * a - b * b) / (2 * a * b), -1, 1));
  rot.set(about(1, 0, 0, -bend), l);
  multiplyInto(upper, 0, rot, l, neck, 0);
  neckAt.set(rotate(upper, 0, 0, -a, 0));
  add(neckAt, rotate(neck, 0, 0, -b, 0), neckAt);
  multiplyInto(between(neckAt[0], neckAt[1], neckAt[2], x, y, z), 0, upper, 0, upper, 0);
  conjugateInto(joint, 0, inverse, 0);
  multiplyInto(inverse, 0, upper, 0, rot, u);
}

/** `shoulder` = the joint of the arm in the axes of the body, `joint` = how what carries the arm is turned. */
function findShoulder({ rot, hips }: Pose, side: 0 | 1, scale: number): void {
  const names = LIMBS[side];
  const clavicle = REST[names.clavicle];
  const arm = REST[names.upper];
  shoulder[0] = hips[0];
  shoulder[1] = HIPS_HEIGHT * scale + hips[1];
  shoulder[2] = hips[2];
  add(shoulder, rotate(rot, HIPS, 0, REST.spine[1] * scale, 0), shoulder);
  multiplyInto(rot, HIPS, rot, SPINE, joint, 0);
  add(shoulder, rotate(joint, 0, 0, REST.chest[1] * scale, 0), shoulder);
  multiplyInto(joint, 0, rot, CHEST, joint, 0);
  add(shoulder, rotate(joint, 0, clavicle[0] * scale, clavicle[1] * scale, clavicle[2] * scale), shoulder);
  multiplyInto(joint, 0, rot, BONE_INDEX[names.clavicle] * 4, joint, 0);
  add(shoulder, rotate(joint, 0, arm[0] * scale, arm[1] * scale, arm[2] * scale), shoulder);
}

function add(a: Float64Array, b: Float64Array, out: Float64Array): void {
  out[0] = a[0] + b[0];
  out[1] = a[1] + b[1];
  out[2] = a[2] + b[2];
}
