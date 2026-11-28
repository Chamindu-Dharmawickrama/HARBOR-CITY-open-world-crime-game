import { clamp01 } from '../../core/math';

export const PERCEPTION = {
  /** Half-angle of clear vision and of peripheral vision (rad). */
  fov: 1.1,
  peripheral: 1.75,
  /** Sight range by day and at night (m). */
  range: 50,
  nightRange: 26,
  /** Awareness gained per second at point-blank range in clear view. */
  noticeRate: 2.6,
  /** Distance (m) at which the rate has halved. */
  noticeHalf: 9,
  peripheralFactor: 0.35,
  crouchFactor: 0.55,
  /** Standing still is harder to notice than moving. */
  stillFactor: 0.8,
  movingFactor: 1.25,
  /** Awareness lost per second while nothing is seen (before the target was spotted). */
  decay: 0.22,
  /** Footsteps are heard within these distances (m) by gait. */
  hearSprint: 10,
  hearRun: 6,
  hearWalk: 2.5,
  hearCrouch: 1,
  /** A gunshot this close with a clear line of sight gives the shooter away at once. */
  shotSpotRange: 28,
} as const;

/** What the eyes report about the target this tick. */
export interface SightSample {
  /** The target is within range and nothing blocks the line of sight. */
  lineOfSight: boolean;
  distance: number;
  /** Angle between the facing direction and the target (rad). */
  angle: number;
  crouched: boolean;
  /** Horizontal speed of the target (m/s). */
  speed: number;
  /** 0 = darkest night, 1 = full daylight. */
  light: number;
}

/** Rate (per second) at which awareness of a seen target grows. 0 when it cannot be seen. */
export function noticeRate(s: SightSample): number {
  if (!s.lineOfSight || s.angle > PERCEPTION.peripheral) return 0;
  const range = PERCEPTION.nightRange + (PERCEPTION.range - PERCEPTION.nightRange) * clamp01(s.light);
  if (s.distance > range) return 0;
  let rate = PERCEPTION.noticeRate / (1 + (s.distance / PERCEPTION.noticeHalf) ** 1.4);
  if (s.angle > PERCEPTION.fov) rate *= PERCEPTION.peripheralFactor;
  if (s.crouched) rate *= PERCEPTION.crouchFactor;
  rate *= s.speed > 1 ? PERCEPTION.movingFactor : PERCEPTION.stillFactor;
  rate *= 0.45 + 0.55 * clamp01(s.light);
  return rate;
}

/** How far footsteps of a gait carry (m). */
export function footstepRange(speed: number, crouched: boolean): number {
  if (speed < 0.3) return 0;
  if (crouched) return PERCEPTION.hearCrouch;
  if (speed > 6) return PERCEPTION.hearSprint;
  if (speed > 3) return PERCEPTION.hearRun;
  return PERCEPTION.hearWalk;
}

/**
 * One fighter's knowledge of its target: an awareness meter (time-to-notice by distance, light,
 * stance and movement), whether it is seen right now, and the last known position with its age.
 * Hearing (gunshots, footsteps) and being hit feed the same memory.
 */
export class Awareness {
  /** 0..1; reaching 1 means spotted (combat). */
  level = 0;
  /** Seen this tick. */
  visible = false;
  /** Has a position (seen, heard, told by a squad mate or shot at from there). */
  known = false;
  readonly last = { x: 0, y: 0, z: 0 };
  /** Seconds since the last position update, and since actually seen. */
  age = Infinity;
  sinceSeen = Infinity;
  /** Something heard and not yet looked into (investigate). */
  heard = false;

  get spotted(): boolean {
    return this.level >= 1;
  }

  /** Advances with one sight sample of a target at (x, y, z). */
  see(dt: number, s: SightSample, x: number, y: number, z: number): void {
    this.age += dt;
    this.sinceSeen += dt;
    const rate = noticeRate(s);
    if (rate > 0) this.level = Math.min(1, this.level + rate * dt);
    else if (!this.spotted) this.level = Math.max(0, this.level - PERCEPTION.decay * dt);
    // Mid-fight a target in the line of sight is tracked wherever it is; before that it must be
    // noticed first.
    const range = PERCEPTION.nightRange + (PERCEPTION.range - PERCEPTION.nightRange) * clamp01(s.light);
    this.visible = this.spotted ? s.lineOfSight && s.distance <= range : rate > 0 && this.level >= 0.6;
    if (this.visible) this.remember(x, y, z, true);
  }

  /** A sound at (x, y, z): raises awareness and gives a position to investigate. */
  hear(x: number, y: number, z: number, strength: number): void {
    this.level = Math.max(this.level, Math.min(0.95, 0.35 + strength * 0.6));
    if (!this.spotted || !this.visible) this.remember(x, y, z, false);
    this.heard = true;
  }

  /** Being shot from (x, y, z), or told by a squad mate: fully alert with a position. */
  alert(x: number, y: number, z: number): void {
    this.level = 1;
    this.remember(x, y, z, false);
  }

  remember(x: number, y: number, z: number, seen: boolean): void {
    this.known = true;
    this.last.x = x;
    this.last.y = y;
    this.last.z = z;
    this.age = 0;
    if (seen) this.sinceSeen = 0;
  }

  /** Forgets the target (calmed down). */
  reset(): void {
    this.level = 0;
    this.visible = false;
    this.known = false;
    this.heard = false;
    this.age = Infinity;
    this.sinceSeen = Infinity;
  }
}
