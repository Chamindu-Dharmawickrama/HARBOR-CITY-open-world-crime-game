import { BONE_COUNT, BONE_INDEX, BONES, type BoneName } from '../rig/skeleton-def';
import type { Pose } from './pose';

/** A key: [normalised time 0..1, x°, y°, z°] (Euler angles in degrees, or metres for hips). */
export type Key = readonly [number, number, number, number];

/** Small things people have in their hand. */
export type HandItem = 'phone' | 'snack';

/** Authored animation data (lives in src/content/animations.ts). */
export interface ClipDef {
  name: string;
  /** Length of one cycle (looping) or of the whole move (one-shot), seconds. */
  duration: number;
  loop: boolean;
  tracks: Partial<Record<BoneName, readonly Key[]>>;
  /** Hips translation offset keys [t, x, y, z] in metres. */
  hips?: readonly Key[];
  /** Locomotion cycles: distance covered per cycle (m) at `speed` (m/s), reference body. */
  stride?: number;
  speed?: number;
  /** Way of travel as seen from the pelvis (deg, + = to the left), and whether this is a gait for a crouch. */
  direction?: number;
  crouched?: boolean;
  /** Share of the cycle for which each foot stands (left, right). */
  stances?: readonly [number, number];
  /** A gait that spares a leg (1 = the left one, −1 = the right one), and when the right foot comes down. */
  limp?: number;
  second?: number;
  /** Sitting: height of the pelvis (m) whatever the size of the body; and what the right hand holds. */
  seat?: number;
  holds?: HandItem;
  /** Laid over somebody it comes and goes in this time (s). */
  fade?: number;
}

interface Track {
  bone: number;
  keys: readonly Key[];
}

/**
 * Samples keyframed Euler tracks with Catmull-Rom interpolation (wrapping for loops, clamped
 * for one-shots). Bones without a track keep their rest (identity) rotation.
 */
export class Clip {
  readonly name: string;
  readonly duration: number;
  readonly loop: boolean;
  /** Stride (m per cycle) and design speed (m/s) of a locomotion cycle, else 0. */
  readonly stride: number;
  readonly speed: number;
  readonly direction: number;
  readonly crouched: boolean;
  readonly stances: readonly [number, number];
  readonly limp: number;
  readonly second: number;
  readonly seat: number;
  readonly holds: HandItem | null;
  readonly fade: number;
  /** The bones it moves (a mask for blending it over another pose). */
  readonly bones: Uint8Array;
  /** It moves the pelvis: nobody can walk meanwhile. */
  readonly whole: boolean;
  private readonly tracks: Track[];
  private readonly hipsKeys: readonly Key[] | null;
  private readonly tmp = new Float64Array(3);

  constructor(def: ClipDef) {
    this.name = def.name;
    this.duration = def.duration;
    this.loop = def.loop;
    this.stride = def.stride ?? 0;
    this.speed = def.speed ?? 0;
    this.direction = def.direction ?? 0;
    this.crouched = def.crouched ?? false;
    this.stances = def.stances ?? [0, 0];
    this.limp = def.limp ?? 0;
    this.second = def.second ?? 0.5;
    this.seat = def.seat ?? 0;
    this.holds = def.holds ?? null;
    this.fade = def.fade ?? 0.35;
    this.tracks = [];
    this.bones = new Uint8Array(BONE_COUNT);
    for (const bone of BONES) {
      const keys = def.tracks[bone];
      if (keys && keys.length > 0)
        this.tracks.push({ bone: BONE_INDEX[bone], keys: validateKeys(def.name, bone, keys) });
    }
    for (const { bone } of this.tracks) this.bones[bone] = 1;
    this.whole = this.bones[BONE_INDEX.hips] === 1;
    this.hipsKeys = def.hips && def.hips.length > 0 ? validateKeys(def.name, 'hips', def.hips) : null;
  }

  /**
   * Writes the pose at `time` seconds (looping clips wrap; one-shots clamp to the last frame).
   * With a mask only the masked bones (and the hips offset if the hips are masked) are evaluated;
   * the rest stay at rest.
   */
  sample(time: number, out: Pose, mask?: Uint8Array): void {
    out.identity();
    const t = this.normalized(time);
    for (const track of this.tracks) {
      if (mask && mask[track.bone] === 0) continue;
      evaluate(track.keys, t, this.loop, this.tmp);
      out.setEuler(track.bone, this.tmp[0], this.tmp[1], this.tmp[2]);
    }
    if (this.hipsKeys && (!mask || mask[BONE_INDEX.hips] !== 0)) {
      evaluate(this.hipsKeys, t, this.loop, this.tmp);
      out.hips[0] = this.tmp[0];
      out.hips[1] = this.tmp[1];
      out.hips[2] = this.tmp[2];
    }
  }

  normalized(time: number): number {
    if (this.duration <= 0) return 0;
    if (this.loop) {
      const t = (time / this.duration) % 1;
      return t < 0 ? t + 1 : t;
    }
    return Math.min(1, Math.max(0, time / this.duration));
  }
}

function validateKeys(clip: string, bone: string, keys: readonly Key[]): readonly Key[] {
  for (let i = 0; i < keys.length; i++) {
    const t = keys[i][0];
    if (t < 0 || t > 1 || (i > 0 && t <= keys[i - 1][0])) {
      throw new Error(`Clip ${clip}/${bone}: key times must increase within [0, 1]`);
    }
  }
  return keys;
}

/** Catmull-Rom interpolation of key values at normalised time t. */
function evaluate(keys: readonly Key[], t: number, loop: boolean, out: Float64Array): void {
  const n = keys.length;
  if (n === 1) {
    const k = keys[0];
    out[0] = k[1];
    out[1] = k[2];
    out[2] = k[3];
    return;
  }
  // Find segment i such that keys[i].t <= t < keys[i+1].t (wrapping for loops).
  let i = n - 1;
  for (let k = 0; k < n; k++) {
    if (keys[k][0] > t) {
      i = k - 1;
      break;
    }
  }
  let t0: number;
  let t1: number;
  let i0: number;
  let i1: number;
  if (i < 0) {
    if (!loop) return copyKey(keys[0], out);
    i0 = n - 1;
    i1 = 0;
    t0 = keys[n - 1][0] - 1;
    t1 = keys[0][0];
  } else if (i === n - 1) {
    if (!loop) return copyKey(keys[n - 1], out);
    i0 = n - 1;
    i1 = 0;
    t0 = keys[n - 1][0];
    t1 = keys[0][0] + 1;
  } else {
    i0 = i;
    i1 = i + 1;
    t0 = keys[i0][0];
    t1 = keys[i1][0];
  }
  const u = t1 > t0 ? (t - t0 + (t < t0 ? 1 : 0)) / (t1 - t0) : 0;
  const prev = loop ? (i0 - 1 + n) % n : Math.max(0, i0 - 1);
  const next = loop ? (i1 + 1) % n : Math.min(n - 1, i1 + 1);
  const p0 = keys[prev];
  const p1 = keys[i0];
  const p2 = keys[i1];
  const p3 = keys[next];
  const u2 = u * u;
  const u3 = u2 * u;
  for (let c = 1; c <= 3; c++) {
    const a = p0[c];
    const b = p1[c];
    const d = p2[c];
    const e = p3[c];
    out[c - 1] =
      0.5 * (2 * b + (-a + d) * u + (2 * a - 5 * b + 4 * d - e) * u2 + (-a + 3 * b - 3 * d + e) * u3);
  }
}

function copyKey(key: Key, out: Float64Array): void {
  out[0] = key[1];
  out[1] = key[2];
  out[2] = key[3];
}

export type ClipLibrary = Readonly<Record<string, Clip>>;
