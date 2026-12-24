import { angleDelta, clamp, smoothstep } from '../../core/math';
import { emptyLeg, placeAnkle, readLeg, shortfall, type LegState } from './leg-solver';
import type { Pose } from './pose';

export const FOOTWORK = {
  /** Below this speed (m/s) feet stand until they are too far from where the body wants them. */
  standing: 0.3,
  /** Braking harder than this (m/s²) below this speed (m/s), the free foot goes down where the body comes to a halt. */
  brake: 8,
  brakeBelow: 3.6,
  /** A foot steps when it is this far (m) or this much turned (rad) from its place under the body. */
  far: 0.13,
  turned: 0.65,
  /** Time of a step (s), its height (m), and how much of the coming turn it takes in advance. */
  stepTime: 0.24,
  stepHeight: 0.055,
  /** Least height of a swinging foot in the middle of its way (m). */
  clearance: 0.04,
  lead: 0.8,
  leadMax: 0.6,
  /** Once nothing has moved for this long (s), the feet are put right. */
  settle: 0.35,
  /** Speeding up (m/s²) or turning (rad/s) faster than this lets go of the plain gait. */
  push: 1.2,
  turn: 0.8,
  /** While walking a standing foot turns on its ball beyond this (rad), and gives way beyond this distance (m). */
  pivot: 0.45,
  give: 0.6,
  /** So that a foot can stay where it is, the pelvis comes down by this at most (m), then the heel up by this (rad). */
  dip: 0.08,
  raise: 0.95,
} as const;

/** How the body moved: where it is drawn, or (x not a number) its speed and way of travel. */
export interface BodyMotion {
  x: number;
  z: number;
  heading: number;
  speed: number;
  course: number;
}

/** Where each foot is in its own cycle (0 = the left one): down at 0, up again at `stanceOf`. */
export interface Steps {
  phaseOf(foot: 0 | 1): number;
  stanceOf(foot: 0 | 1): number;
}

/**
 * free: goes along with the animation; held: stands on its place in the world; step: on its way to where the body wants it;
 * swing: in the air in a gait, what it was off by fades away.
 */
type Mode = 'free' | 'held' | 'step' | 'swing';

interface Foot {
  mode: Mode;
  /** Where the ankle was drawn last, in the axes of the body (m, rad); carried along with the ground. */
  x: number;
  z: number;
  yaw: number;
  /** Held: the point it stands on, and whether that is the ball (else the heel). */
  onX: number;
  onZ: number;
  ball: boolean;
  /** Progress of a step 0..1; of a swing: where it began. */
  t: number;
  /** Off the animation when the swing began; height of the step (share of `stepHeight`). */
  ox: number;
  oz: number;
  oyaw: number;
  high: number;
  lift: number;
  raise: number;
  /** Least height of the sole over the ground (m): in the air a foot must not drag. */
  clear: number;
  /** Its place under a standing body. */
  restX: number;
  restZ: number;
  restYaw: number;
}

const foot = (side: number): Foot => ({
  ...{ mode: 'free', x: 0, z: 0, yaw: 0, onX: 0, onZ: 0, ball: true, t: 0 },
  ...{ ox: 0, oz: 0, oyaw: 0, high: 0, lift: 0, raise: 0, clear: 0 },
  ...{ restX: side * 0.1, restZ: 0, restYaw: side * 0.14 },
});
const legs: readonly [LegState, LegState] = [emptyLeg(), emptyLeg()];
/** Where a step goes. */
const goal = { x: 0, z: 0, yaw: 0 };

/**
 * Feet that stand where they were put. In a steady gait the animation takes care of that by itself; while somebody starts,
 * stops or turns, this keeps every standing foot in its place in the world and lets it take a step when the body has got
 * too far away. Nothing to do (nobody starts, stops or turns) costs nothing.
 */
export class Footwork {
  /** Whether the feet are being placed right now. */
  active = false;
  private readonly feet = [foot(1), foot(-1)] as const;
  private lastX = Number.NaN;
  private lastZ = Number.NaN;
  private lastHeading = Number.NaN;
  private lastSpeed = 0;
  private turnRate = 0;
  /** Seconds without a start, a stop or a turn. */
  private calm = 0;
  private dip = 0;

  /** Lets go of the ground (in the air, down, seated): the feet follow the animation again. */
  release(): void {
    this.active = false;
    this.dip = 0;
    this.lastHeading = Number.NaN;
    for (const f of this.feet) f.mode = 'free';
  }

  /**
   * Corrects the legs of `pose`. `steps`: the gait they are in; `restless`: the standing pose itself is changing.
   */
  update(pose: Pose, motion: BodyMotion, steps: Steps, dt: number, scale: number, restless = false): void {
    if (dt <= 0) return;
    // The way of the body since the last picture, in its own axes.
    const h = motion.heading;
    const turned = Number.isNaN(this.lastHeading) ? 0 : angleDelta(this.lastHeading, h);
    let left = Math.sin(motion.course) * motion.speed * dt;
    let ahead = Math.cos(motion.course) * motion.speed * dt;
    if (!Number.isNaN(motion.x) && !Number.isNaN(this.lastX)) {
      const dx = motion.x - this.lastX;
      const dz = motion.z - this.lastZ;
      left = dx * Math.cos(h) - dz * Math.sin(h);
      ahead = dx * Math.sin(h) + dz * Math.cos(h);
    }
    const jumped = left * left + ahead * ahead > 1 || Math.abs(turned) > 1.2;
    const change = (motion.speed - this.lastSpeed) / dt;
    this.lastX = motion.x;
    this.lastZ = motion.z;
    this.lastHeading = h;
    this.lastSpeed = motion.speed;
    this.turnRate += (turned / dt - this.turnRate) * Math.min(1, dt * 12);
    if (jumped) {
      for (const f of this.feet) f.mode = 'free';
      this.active = false;
      return;
    }
    const standing = motion.speed < FOOTWORK.standing;
    const stir = restless || Math.abs(change) > FOOTWORK.push || Math.abs(turned) > FOOTWORK.turn * dt;
    this.calm = stir ? 0 : this.calm + dt;
    if (!this.active && !stir) return;

    const fresh = !this.active;
    this.active = true;
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i];
      const leg = readLeg(pose, i as 0 | 1, scale, legs[i]);
      if (fresh) {
        // Drawn by the animation until now: standing, the feet were under the body before it moved.
        f.x = leg.x;
        f.z = leg.z;
        f.yaw = leg.yaw;
        f.lift = 0;
        f.raise = 0;
        f.clear = 0;
        f.mode = 'free';
      }
      if (!fresh || standing) carry(f, left, ahead, turned);
      if (fresh && standing) hold(f, leg);
    }
    if (standing) this.stand(dt, scale);
    else if (change < -FOOTWORK.brake && motion.speed < FOOTWORK.brakeBelow) {
      this.halt(motion, -change, dt, scale);
    } else this.walk(steps, dt, scale);
    this.place(pose, dt, scale, h);
  }

  /** On the spot: feet stay until the body has turned or moved too far away, then one after the other steps after it. */
  private stand(dt: number, scale: number): void {
    const limit = this.calm < FOOTWORK.settle ? 1 : Math.max(0.05, 1 - (this.calm - FOOTWORK.settle) / 0.4);
    const time = FOOTWORK.stepTime / (1 + Math.abs(this.turnRate) / 5);
    const lead = clamp(this.turnRate * time * FOOTWORK.lead, -FOOTWORK.leadMax, FOOTWORK.leadMax);
    let worst = -1;
    let most = limit;
    let stepping = false;
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i];
      const leg = legs[i];
      f.restX = leg.x;
      f.restZ = leg.z;
      f.restYaw = leg.yaw;
      // Came to a halt with this foot in the air: it goes down where the body stands.
      if (f.mode === 'swing' || f.mode === 'free') lift(f);
      if (f.mode === 'step') {
        stepping = true;
        continue;
      }
      stay(f, leg);
      const off =
        Math.hypot(f.x - leg.x, f.z - leg.z) / (FOOTWORK.far * scale) +
        Math.abs(angleDelta(leg.yaw, f.yaw)) / FOOTWORK.turned;
      if (off > most) {
        most = off;
        worst = i;
      }
    }
    if (worst >= 0 && !stepping) lift(this.feet[worst]);
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i];
      if (f.mode !== 'step') continue;
      const leg = legs[i];
      const cos = Math.cos(lead);
      const sin = Math.sin(lead);
      goal.x = leg.x * cos + leg.z * sin;
      goal.z = leg.z * cos - leg.x * sin;
      goal.yaw = leg.yaw + lead;
      step(f, leg, dt / time, scale);
    }
  }

  /** Braking: the foot in the air goes down where the body will stand, the other one stays behind until then. */
  private halt(motion: BodyMotion, brake: number, dt: number, scale: number): void {
    const time = motion.speed / brake;
    const way = (motion.speed * time) / 2;
    const inAir = this.feet.some((f) => f.mode === 'swing' || f.mode === 'free' || f.mode === 'step');
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i];
      const leg = legs[i];
      if (f.mode === 'swing' || f.mode === 'free') lift(f);
      if (f.mode === 'held') {
        stay(f, leg);
        // Far behind already, and the other foot stands: this one follows.
        if (!inAir && Math.hypot(f.x - f.restX, f.z - f.restZ) > 2 * FOOTWORK.far * scale) lift(f);
      }
      if (f.mode !== 'step') continue;
      goal.x = f.restX + Math.sin(motion.course) * way;
      goal.z = f.restZ + Math.cos(motion.course) * way;
      goal.yaw = f.restYaw;
      step(f, leg, dt / Math.max(FOOTWORK.stepTime * 0.6, Math.min(FOOTWORK.stepTime, time)), scale);
    }
  }

  /** Walking and running: a foot that stands keeps its place, one that swings gets back to where the gait has it. */
  private walk(steps: Steps, dt: number, scale: number): void {
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i];
      const leg = legs[i];
      const own = steps.phaseOf(i as 0 | 1);
      const stance = steps.stanceOf(i as 0 | 1);
      if (own < stance) {
        if (f.mode === 'step') {
          goal.x = leg.x;
          goal.z = leg.z;
          goal.yaw = leg.yaw;
          step(f, leg, dt / (FOOTWORK.stepTime * 0.6), scale);
          continue;
        }
        if (f.mode !== 'held') hold(f, leg);
        const twist = angleDelta(leg.yaw, f.yaw);
        f.yaw = leg.yaw + clamp(twist, -FOOTWORK.pivot, FOOTWORK.pivot);
        stay(f, leg);
        if (Math.hypot(f.x - leg.x, f.z - leg.z) > FOOTWORK.give * scale) lift(f);
        continue;
      }
      const s = (own - stance) / (1 - stance);
      if (f.mode === 'held' || f.mode === 'step') {
        f.mode = 'swing';
        f.t = Math.min(s, 0.8);
        f.ox = f.x - leg.x;
        f.oz = f.z - leg.z;
        f.oyaw = angleDelta(leg.yaw, f.yaw);
      }
      const k = f.mode === 'free' ? 0 : 1 - smoothstep(f.t, 0.95, s);
      f.x = leg.x + f.ox * k;
      f.z = leg.z + f.oz * k;
      f.yaw = leg.yaw + f.oyaw * k;
      f.lift *= Math.exp(-14 * dt);
      f.clear = FOOTWORK.clearance * scale * Math.sin(Math.PI * s);
    }
  }

  /** Moves the legs to where the feet are, the pelvis a little lower if they do not reach. */
  private place(pose: Pose, dt: number, scale: number, heading: number): void {
    let need = 0;
    let off = 0;
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i];
      const leg = legs[i];
      if (f.mode === 'held') need = Math.max(need, shortfall(leg, f.x, leg.y, f.z, scale));
      const twist = Math.abs(angleDelta(leg.yaw, f.yaw));
      off = Math.max(off, Math.hypot(f.x - leg.x, f.z - leg.z) + twist * 0.1 + f.lift + f.raise * 0.1);
    }
    const wanted = Math.min(need, FOOTWORK.dip * scale);
    this.dip += (wanted - this.dip) * (1 - Math.exp(-(wanted > this.dip ? 40 : 12) * dt));
    if (off < 0.005 && this.dip < 0.003 && this.calm > 0.15) {
      this.release();
      this.lastHeading = heading;
      return;
    }
    pose.hips[1] -= this.dip;
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i];
      const leg = legs[i];
      leg.jy -= this.dip;
      const turn = angleDelta(leg.yaw, f.yaw);
      let { x, z } = f;
      // Whatever the animation has the foot do, a sole does not go into the ground.
      let y = leg.y + Math.max(f.lift, f.clear - Math.min(leg.heelY, leg.ballY));
      const want = f.mode === 'held' && f.ball ? raiseFor(leg, f, scale) : 0;
      f.raise = want > f.raise ? want : Math.max(want, f.raise - dt * 6);
      if (f.raise > 0.01) {
        // Up on the ball: the ankle turns about it.
        const up = leg.y - leg.ballY;
        const back = Math.hypot(leg.x - leg.ballX, leg.z - leg.ballZ);
        const cos = Math.cos(f.raise);
        const sin = Math.sin(f.raise);
        const nearer = back - (back * cos - up * sin);
        y += up * cos + back * sin - up;
        x += Math.sin(f.yaw) * nearer;
        z += Math.cos(f.yaw) * nearer;
      }
      placeAnkle(pose, i as 0 | 1, leg, x, y, z, turn, f.raise, f.mode !== 'held', scale);
    }
  }
}

/** How far the heel has to come up (rad) for the leg to reach a foot that stays behind. */
function raiseFor(leg: LegState, f: Foot, scale: number): number {
  const missing = shortfall(leg, f.x, leg.y, f.z, scale);
  if (missing < 0.002) return 0;
  // Coming up by `missing` and as much again nearer: an ankle 15 cm from the ball gives both.
  return Math.min(FOOTWORK.raise, missing / (0.16 * scale));
}

function lift(f: Foot): void {
  f.mode = 'step';
  f.t = 0;
  f.clear = 0;
}

/** Puts a foot down where it is drawn now. */
function hold(f: Foot, leg: LegState): void {
  f.mode = 'held';
  f.lift = 0;
  f.clear = 0;
  f.ball = leg.ballY <= leg.heelY + 0.002;
  anchor(f, leg);
}

/** The point the foot stands on, from where its ankle is drawn. */
function anchor(f: Foot, leg: LegState): void {
  const turn = angleDelta(leg.yaw, f.yaw);
  const dx = (f.ball ? leg.ballX : leg.heelX) - leg.x;
  const dz = (f.ball ? leg.ballZ : leg.heelZ) - leg.z;
  f.onX = f.x + dx * Math.cos(turn) + dz * Math.sin(turn);
  f.onZ = f.z + dz * Math.cos(turn) - dx * Math.sin(turn);
}

/** A held foot: its ankle goes where the animation has it above the point it stands on (it rolls from the heel to the ball). */
function stay(f: Foot, leg: LegState): void {
  const turn = angleDelta(leg.yaw, f.yaw);
  const dx = leg.x - (f.ball ? leg.ballX : leg.heelX);
  const dz = leg.z - (f.ball ? leg.ballZ : leg.heelZ);
  f.x = f.onX + dx * Math.cos(turn) + dz * Math.sin(turn);
  f.z = f.onZ + dz * Math.cos(turn) - dx * Math.sin(turn);
  const ball = leg.ballY <= leg.heelY + 0.002;
  if (ball === f.ball) return;
  f.ball = ball;
  anchor(f, leg);
}

/** Brings a stepping foot nearer to `goal`; `dt` in shares of the step. */
function step(f: Foot, leg: LegState, dt: number, scale: number): void {
  const before = f.t;
  f.t = Math.min(1, f.t + dt);
  // The share of what is left that this picture covers.
  const from = 1 - smoothstep(0, 1, before);
  const to = 1 - smoothstep(0, 1, f.t);
  const k = from > 1e-4 ? 1 - to / from : 1;
  const dx = goal.x - f.x;
  const dz = goal.z - f.z;
  if (before === 0) f.high = Math.min(1, 0.35 + Math.hypot(dx, dz) / 0.25);
  f.x += dx * k;
  f.z += dz * k;
  f.yaw += angleDelta(f.yaw, goal.yaw) * k;
  // Whatever the animation has the foot do, it is on the ground at the end.
  const drawn = Math.min(leg.heelY, leg.ballY);
  f.lift = f.high * FOOTWORK.stepHeight * scale * Math.sin(Math.PI * f.t) - drawn * smoothstep(0.3, 1, f.t);
  if (f.t >= 1) hold(f, leg);
}

/** A place on the ground, seen from a body that has moved (`left`, `ahead`) and turned. */
function carry(f: Foot, left: number, ahead: number, turned: number): void {
  const cos = Math.cos(turned);
  const sin = Math.sin(turned);
  const { x, z, onX, onZ } = f;
  f.x = x * cos - z * sin - left;
  f.z = x * sin + z * cos - ahead;
  f.onX = onX * cos - onZ * sin - left;
  f.onZ = onX * sin + onZ * cos - ahead;
  f.yaw = angleDelta(turned, f.yaw);
}
