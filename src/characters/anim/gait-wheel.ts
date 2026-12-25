import { wrapAngle } from '../../core/math';
import type { Clip, ClipLibrary } from './clip';
import { blendPoses, Pose } from './pose';

const DEG = Math.PI / 180;
/** A direction that adds less than this is left out (its clips need not be read). */
const TRACE = 0.02;
/** Below this speed (m/s) people stand. */
const STANDING = 1e-3;

/** The gaits for one direction, slowest first. */
interface Spoke {
  /** Radians, + = to the left. */
  readonly angle: number;
  readonly gaits: readonly Clip[];
}

/** What one direction adds to a pose: two neighbouring gaits (`lo` null = standing). */
interface Part {
  lo: Clip | null;
  hi: Clip;
  /** Weight of `hi`. */
  k: number;
  stride: number;
}

/** The ways of going about on foot; limping: which leg is hurt. */
export type Carriage = 'upright' | 'crouched' | 'limpL' | 'limpR';

const spokesOf = new WeakMap<ClipLibrary, Record<Carriage, Spoke[]>>();

function carriageOf(clip: Clip): Carriage {
  if (clip.crouched) return 'crouched';
  return clip.limp === 0 ? 'upright' : clip.limp > 0 ? 'limpL' : 'limpR';
}

/** All gaits of a library by direction, sorted by angle (made once per library). */
function spokes(library: ClipLibrary, carriage: Carriage): Spoke[] {
  let known = spokesOf.get(library);
  if (!known) {
    const sort = (which: Carriage): Spoke[] => {
      const byDirection = new Map<number, Clip[]>();
      for (const clip of Object.values(library)) {
        if (clip.stride <= 0 || carriageOf(clip) !== which) continue;
        const angle = wrapAngle(clip.direction * DEG);
        const list = byDirection.get(angle) ?? [];
        list.push(clip);
        byDirection.set(angle, list);
      }
      return [...byDirection]
        .map(([angle, gaits]) => ({ angle, gaits: gaits.sort((a, b) => a.speed - b.speed) }))
        .sort((a, b) => a.angle - b.angle);
    };
    known = {
      upright: sort('upright'),
      crouched: sort('crouched'),
      limpL: sort('limpL'),
      limpR: sort('limpR'),
    };
    spokesOf.set(library, known);
  }
  return known[carriage];
}

// The poses being blended: every wheel is read from start to end before the next one.
const one = new Pose();
const other = new Pose();
const scratch = new Pose();

/**
 * Walking and running in any direction: a blend over the direction of travel (as the pelvis sees it) and the speed. All
 * gaits share one phase (left foot down at 0), and the phase advances with the ground covered: speed ÷ stride of the
 * blend. Two neighbouring directions are weighted so that their strides add up to the way of travel. A standing foot
 * therefore stays where it is, whatever the speed and direction.
 */
export class GaitWheel {
  phase = 0;
  /** From this speed on (m/s) nothing of the standing pose is left. */
  readonly slowest: number;
  private readonly spokes: readonly Spoke[];
  /** Clock of the standing clip. */
  private restTime = 0;
  private rest: Pose | null = null;
  private readonly a: Part;
  private readonly b: Part;
  /** Weight of part b. */
  private turn = 0;
  private speed = 0;

  constructor(
    library: ClipLibrary,
    private readonly still: Clip,
    carriage: Carriage = 'upright',
  ) {
    this.spokes = spokes(library, carriage);
    if (this.spokes.length === 0) throw new Error('GaitWheel: no gaits');
    const hi = this.spokes[0].gaits[0];
    this.slowest = Math.max(...this.spokes.map((s) => s.gaits[0].speed));
    this.a = { lo: null, hi, k: 0, stride: 0 };
    this.b = { lo: null, hi, k: 0, stride: 0 };
  }

  /**
   * Goes on by `dt` at `speed` toward `angle` (radians from straight ahead, + = to the left) and writes the pose. `scale`
   * is the height of the body relative to the reference (longer legs, longer strides); `rest` stands in for the
   * standing clip.
   */
  update(speed: number, angle: number, dt: number, out: Pose, scale = 1, rest: Pose | null = null): void {
    this.rest = rest;
    this.restTime += dt;
    this.speed = speed;
    const covered = this.choose(speed, wrapAngle(angle));
    const rate =
      speed > STANDING && covered > 0
        ? speed / (covered * scale)
        : this.still.duration > 0
          ? 1 / this.still.duration
          : 0;
    this.phase = (this.phase + dt * rate) % 1;
    this.read(this.phase, out);
  }

  /**
   * The pose of the last update with the phase shifted by `offset` cycles (half a cycle on, each arm and leg is at the
   * other end of its swing: the mean of the two is the carriage). `mask`: only those bones.
   */
  sampleShifted(offset: number, out: Pose, mask?: Uint8Array): void {
    this.read((((this.phase + offset) % 1) + 1) % 1, out, mask);
  }

  /** Share of the cycle for which this foot stands (0 = the left one), at the speed of the last update. */
  stanceOf(foot: 0 | 1): number {
    const { a, b, turn } = this;
    if (this.speed <= STANDING) return 1;
    return stanceIn(a, foot) * (1 - turn) + (turn > 0 ? stanceIn(b, foot) * turn : 0);
  }

  /** Where this foot is in its own cycle (0..1): down at 0, up at `stanceOf`. */
  phaseOf(foot: 0 | 1): number {
    return foot === 0 ? this.phase : (this.phase + 1 - this.second) % 1;
  }

  /** The phase counted in steps: the left foot comes down at 0 and the right one at 0.5, however uneven the gait. */
  get beat(): number {
    const { phase, second } = this;
    return phase < second ? (phase / second) * 0.5 : 0.5 + ((phase - second) / (1 - second)) * 0.5;
  }

  set beat(value: number) {
    const { second } = this;
    this.phase = value < 0.5 ? value * 2 * second : second + (value - 0.5) * 2 * (1 - second);
  }

  /** When the right foot comes down. */
  private get second(): number {
    const { lo, hi, k } = this.a;
    return lo ? lo.second * (1 - k) + hi.second * k : hi.second;
  }

  /** Picks the clips and their weights; returns the ground one cycle covers (m, 0 = standing). */
  private choose(speed: number, angle: number): number {
    const all = this.spokes;
    const n = all.length;
    let i = n - 1;
    for (let k = 0; k < n; k++) {
      if (all[k].angle > angle) break;
      i = k;
    }
    if (angle < all[0].angle) i = n - 1;
    const from = all[i];
    const to = all[(i + 1) % n];
    bracket(from, speed, this.a);
    this.turn = 0;
    if (from === to) return this.a.stride;
    bracket(to, speed, this.b);
    const past = ahead(from.angle, angle);
    const left = ahead(angle, to.angle);
    const pullA = this.a.stride * Math.sin(past);
    const pullB = this.b.stride * Math.sin(left);
    // The sideways parts of the two strides cancel out.
    let turn = pullA + pullB > 1e-6 ? pullA / (pullA + pullB) : past / (past + left);
    if (turn < TRACE) turn = 0;
    else if (turn > 1 - TRACE) turn = 1;
    this.turn = turn;
    return (1 - turn) * this.a.stride * Math.cos(past) + turn * this.b.stride * Math.cos(left);
  }

  private read(phase: number, out: Pose, mask?: Uint8Array): void {
    const t = this.turn;
    if (t <= 0) this.readPart(this.a, phase, out, mask);
    else if (t >= 1) this.readPart(this.b, phase, out, mask);
    else {
      this.readPart(this.a, phase, one, mask);
      this.readPart(this.b, phase, other, mask);
      blendPoses(one, other, t, out, mask);
    }
  }

  private readPart(part: Part, phase: number, out: Pose, mask?: Uint8Array): void {
    const { lo, hi, k } = part;
    if (k >= 1) {
      hi.sample(phase * hi.duration, out, mask);
      return;
    }
    if (lo) lo.sample(phase * lo.duration, out, mask);
    else if (this.rest) out.copy(this.rest);
    else this.still.sample(this.restTime, out, mask);
    if (k <= 0) return;
    hi.sample(phase * hi.duration, scratch, mask);
    blendPoses(out, scratch, k, out, mask);
  }
}

function stanceIn({ lo, hi, k }: Part, foot: 0 | 1): number {
  return lo ? lo.stances[foot] * (1 - k) + hi.stances[foot] * k : hi.stances[foot];
}

/** The way from angle a to angle b, turning left (0..2π). */
function ahead(a: number, b: number): number {
  const d = b - a;
  return d < 0 ? d + 2 * Math.PI : d;
}

/** The two gaits of a direction next to a speed. */
function bracket(spoke: Spoke, speed: number, out: Part): void {
  const gaits = spoke.gaits;
  const slowest = gaits[0];
  if (speed <= slowest.speed) {
    out.lo = null;
    out.hi = slowest;
    out.k = speed / slowest.speed;
    out.stride = out.k * slowest.stride;
    return;
  }
  for (let i = 0; i + 1 < gaits.length; i++) {
    const lo = gaits[i];
    const hi = gaits[i + 1];
    if (speed > hi.speed) continue;
    out.lo = lo;
    out.hi = hi;
    out.k = (speed - lo.speed) / (hi.speed - lo.speed);
    out.stride = lo.stride * (1 - out.k) + hi.stride * out.k;
    return;
  }
  const fastest = gaits[gaits.length - 1];
  out.lo = null;
  out.hi = fastest;
  out.k = 1;
  out.stride = fastest.stride;
}
