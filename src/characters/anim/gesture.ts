import { smoothstep } from '../../core/math';
import { BONE_COUNT, HIPS_HEIGHT } from '../rig/skeleton-def';
import type { Clip, ClipLibrary, HandItem } from './clip';
import { blendPoses, Pose } from './pose';

/** One clip that is laid over somebody. */
interface Held {
  clip: Clip;
  time: number;
  weight: number;
}

/**
 * What somebody keeps doing over the way they stand or walk: phoning, pointing, folding the hands over the head — or with
 * the whole body, which takes standing still: sitting on a bench, leaning on a wall, kneeling beside somebody. Clips come
 * and go in their own time and move only the bones they have tracks for.
 */
export class GestureLayer {
  private now: Held | null = null;
  /** What they did before is there until the new one has come. */
  private before: Held | null = null;
  private readonly pose = new Pose();

  constructor(
    private readonly library: ClipLibrary,
    private readonly scale: number,
  ) {}

  /** The clip being done, or the one that is just ending. */
  get name(): string | null {
    return this.now?.clip.name ?? null;
  }

  /** How much of it shows (0..1). */
  get weight(): number {
    return this.now ? smoothstep(0, 1, this.now.weight) : 0;
  }

  /** What they have in the right hand for it. */
  get holds(): HandItem | null {
    return this.now && this.now.weight > 0.5 ? this.now.clip.holds : null;
  }

  /** How far it decides where the legs are. */
  get whole(): number {
    return Math.max(wholeOf(this.now), wholeOf(this.before));
  }

  /** How far the pelvis is on a seat: the feet hang from there. */
  get raised(): number {
    return this.now?.clip.seat
      ? this.weight
      : this.before?.clip.seat
        ? smoothstep(0, 1, this.before.weight)
        : 0;
  }

  /** `standing`: not on their way anywhere. */
  update(wanted: string | null, standing: boolean, dt: number, out: Pose): void {
    const clip = wanted === null ? null : (this.library[wanted] ?? null);
    const { now } = this;
    const allowed = clip !== null && (standing || !clip.whole);
    const over = now !== null && !now.clip.loop && now.time >= now.clip.duration;
    if (allowed && clip !== now?.clip) {
      // It goes on where it was if they come back to it at once.
      const back = this.before?.clip === clip ? this.before : null;
      this.before = now;
      this.now = back ?? { clip, time: 0, weight: 0 };
    } else if (now) {
      const wants = allowed && !over;
      now.weight = Math.max(0, now.weight + (wants ? dt : -dt) / now.clip.fade);
      if (now.weight === 0 && clip !== now.clip) this.now = null;
    }
    if (this.now && this.now.weight > 1) this.now.weight = 1;
    const { before } = this;
    if (before) {
      // Under a gesture that has the same bones it stays as it was until it is covered.
      const covered = this.now !== null && covers(this.now.clip, before.clip);
      if (!covered) before.weight -= dt / before.clip.fade;
      if (before.weight <= 0 || (covered && (this.now?.weight ?? 0) >= 1)) this.before = null;
      else this.lay(before, dt, out);
    }
    if (this.now) this.lay(this.now, dt, out);
  }

  private lay(held: Held, dt: number, out: Pose): void {
    held.time += dt;
    const { clip } = held;
    clip.sample(held.time, this.pose);
    const { hips } = this.pose;
    for (let k = 0; k < 3; k++) hips[k] *= this.scale;
    // A seat is as high for everybody.
    if (clip.seat > 0) hips[1] = clip.seat - HIPS_HEIGHT * this.scale;
    blendPoses(out, this.pose, smoothstep(0, 1, held.weight), out, clip.bones);
  }
}

const wholeOf = (held: Held | null): number => (held?.clip.whole ? held.weight : 0);

function covers(clip: Clip, other: Clip): boolean {
  for (let b = 0; b < BONE_COUNT; b++) if (other.bones[b] !== 0 && clip.bones[b] === 0) return false;
  return true;
}
