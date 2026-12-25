import { BONE_COUNT, BONE_INDEX, BONES, type BoneName } from '../rig/skeleton-def';
import type { Pose } from './pose';
import { Timeline } from './timeline';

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
  line: Timeline;
  /** x, y, z per key. */
  values: Float64Array;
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
  private readonly hipsTrack: Track | null;
  /** The key times of the tracks: mostly all of them have the same. */
  private readonly lines: Timeline[] = [];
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
      if (keys && keys.length > 0) this.tracks.push(this.track(BONE_INDEX[bone], bone, keys));
    }
    for (const { bone } of this.tracks) this.bones[bone] = 1;
    this.whole = this.bones[BONE_INDEX.hips] === 1;
    this.hipsTrack = def.hips && def.hips.length > 0 ? this.track(BONE_INDEX.hips, 'hips', def.hips) : null;
  }

  private track(bone: number, label: string, keys: readonly Key[]): Track {
    validateKeys(this.name, label, keys);
    let line = this.lines.find((l) => l.has(keys));
    if (!line) this.lines.push((line = new Timeline(keys, this.loop)));
    return { bone, line, values: Float64Array.from(keys.flatMap((k) => k.slice(1))) };
  }

  /**
   * Writes the pose at `time` seconds (looping clips wrap; one-shots clamp to the last frame).
   * With a mask only the masked bones (and the hips offset if the hips are masked) are evaluated;
   * the rest stay at rest.
   */
  sample(time: number, out: Pose, mask?: Uint8Array): void {
    out.identity();
    const t = this.normalized(time);
    for (const line of this.lines) line.seek(t);
    for (const track of this.tracks) {
      if (mask && mask[track.bone] === 0) continue;
      track.line.read(track.values, this.tmp);
      out.setEuler(track.bone, this.tmp[0], this.tmp[1], this.tmp[2]);
    }
    if (this.hipsTrack && (!mask || mask[BONE_INDEX.hips] !== 0)) {
      this.hipsTrack.line.read(this.hipsTrack.values, this.tmp);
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

function validateKeys(clip: string, bone: string, keys: readonly Key[]): void {
  for (let i = 0; i < keys.length; i++) {
    const t = keys[i][0];
    if (t < 0 || t > 1 || (i > 0 && t <= keys[i - 1][0])) {
      throw new Error(`Clip ${clip}/${bone}: key times must increase within [0, 1]`);
    }
  }
}

export type ClipLibrary = Readonly<Record<string, Clip>>;
