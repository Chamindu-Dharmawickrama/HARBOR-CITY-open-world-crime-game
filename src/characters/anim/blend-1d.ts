import type { Clip } from './clip';
import { blendPoses, Pose } from './pose';

export interface BlendPoint {
  clip: Clip;
  /** Parameter value (e.g. ground speed in m/s) at which this clip plays at full weight. */
  at: number;
}

/**
 * 1D blend space with phase synchronisation: all cyclic clips are authored with the same
 * phase convention (left foot contact at t = 0), so a shared normalised phase keeps feet in step
 * while blending, e.g. walk ↔ run ↔ sprint.
 *
 * Gait clips carry their stride: the phase then advances at speed ÷ stride (the stride blended
 * between the two neighbouring gaits and scaled to the body), so planted feet do not slide at any
 * speed in between. Clips without a stride (idle, crouch) play on their own clock.
 */
export class Blend1D {
  phase = 0;
  /** Clock for clips without a stride (idle breathing). */
  private restTime = 0;
  private readonly a = new Pose();
  private readonly b = new Pose();
  private readonly c = new Pose();
  /** Bracket of the last update (for sampleShifted). */
  private lo: BlendPoint;
  private hi: BlendPoint;
  private weight = 0;
  private rest: Pose | null = null;

  constructor(private readonly points: readonly BlendPoint[]) {
    if (points.length === 0) throw new Error('Blend1D needs at least one clip');
    for (let i = 1; i < points.length; i++) {
      if (points[i].at <= points[i - 1].at) throw new Error('Blend1D points must be increasing');
    }
    this.lo = points[0];
    this.hi = points[0];
  }

  /** Lower bracket index and blend weight for parameter `value`. */
  bracket(value: number): { index: number; weight: number } {
    const pts = this.points;
    if (value <= pts[0].at) return { index: 0, weight: 0 };
    for (let i = 0; i + 1 < pts.length; i++) {
      const lo = pts[i];
      const hi = pts[i + 1];
      if (value <= hi.at) return { index: i, weight: (value - lo.at) / (hi.at - lo.at) };
    }
    return { index: pts.length - 1, weight: 0 };
  }

  /**
   * Advances the shared phase by dt and writes the blended pose. `scale` is the body's height
   * relative to the reference (a longer leg covers more ground per cycle). `rest`, if given,
   * stands in for the first point's clip when that has no stride (the animator's idle stances).
   */
  update(value: number, dt: number, out: Pose, scale = 1, rest: Pose | null = null): void {
    const { index, weight } = this.bracket(value);
    const lo = this.points[index];
    const hi = this.points[Math.min(index + 1, this.points.length - 1)];
    this.lo = lo;
    this.hi = hi;
    this.weight = weight;
    this.rest = rest;
    let rate: number;
    if (lo.clip.stride > 0 && hi.clip.stride > 0) {
      rate = value / ((lo.clip.stride * (1 - weight) + hi.clip.stride * weight) * scale);
    } else if (hi.clip.stride > 0 && weight > 0) {
      // From standing into the slowest gait: its cadence, with steps shortened by the blend.
      rate = hi.at / (hi.clip.stride * scale);
    } else {
      const duration = lo.clip.duration * (1 - weight) + hi.clip.duration * weight;
      rate = duration > 0 ? 1 / duration : 0;
    }
    this.phase = (this.phase + dt * rate) % 1;
    this.restTime += dt;
    this.sampleAt(lo.clip, this.a);
    if (weight <= 0 || lo === hi) {
      out.copy(this.a);
      return;
    }
    this.sampleAt(hi.clip, this.b);
    blendPoses(this.a, this.b, weight, out);
  }

  /**
   * The pose of the last update's blend at the phase shifted by `offset` cycles (half a cycle on,
   * each arm and leg is at the opposite end of its swing: the mean of the two is the carriage).
   */
  sampleShifted(offset: number, out: Pose, mask?: Uint8Array): void {
    const phase = this.phase;
    this.phase = (((phase + offset) % 1) + 1) % 1;
    this.sampleAt(this.lo.clip, this.c, mask);
    if (this.weight <= 0 || this.lo === this.hi) out.copy(this.c);
    else {
      this.sampleAt(this.hi.clip, this.b, mask);
      blendPoses(this.c, this.b, this.weight, out, mask);
    }
    this.phase = phase;
  }

  /** `mask`: evaluate only those bones (see Clip.sample); the rest pose is copied whole. */
  private sampleAt(clip: Clip, out: Pose, mask?: Uint8Array): void {
    if (clip.stride > 0 || clip !== this.points[0].clip) clip.sample(this.phase * clip.duration, out, mask);
    else if (this.rest) out.copy(this.rest);
    else clip.sample(this.restTime, out, mask);
  }
}
