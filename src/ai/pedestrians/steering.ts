import type { NpcCharacter } from '../../characters/npc/npc-character';
import { approach, clamp, smoothstep, wrapAngle } from '../../core/math';
import type { TransformStore } from '../../ecs/transform';
import { Group, interactionGroups } from '../../physics/collision-groups';
import { createRayHit, type PhysicsWorld } from '../../physics/physics-world';
import type { VehicleInstance, VehicleManager } from '../../vehicles/vehicle-manager';
import type { Nearby } from '../nearby';
import type { Pedestrian } from './pedestrian';
import { emptyLinkPoint, type SidewalkNav } from './sidewalk-nav';
import { StandingCar } from './standing-cars';
import type { WalkingLine } from './walking-line';

const GROUND = interactionGroups(0xffff, Group.WORLD);
const SOLID = interactionGroups(0xffff, Group.WORLD | Group.PROP | Group.VEHICLE);
/** Off their path people look where they go: a ball at the height of the chest, and the gap they keep (m). */
const FEEL = { height: 0.85, radius: 0.25, gap: 0.05 } as const;
/** So near the end of a link the furniture of the next one is in the way too (m). */
const AT_NODE = 2.5;
/** Something in the way there: they try to get past it at these angles (rad). */
const PAST = [0.6, 1.1, 1.5] as const;
const MAX_SIDE = 0.9;
/** A startled stop (cowering, turning back). */
const STARTLE_DECEL = 6;
/** The body's velocity never changes faster than this (m/s²), calm and in fear; a jump out of a car's way, EVADE_ACCEL. */
const CALM_ACCEL = 11.5;
const EASY_ACCEL = 7;
const BODY_ACCEL = 15;
export const EVADE_ACCEL = 25;
/** Setting off for a place off the path, and backing off (m/s²). */
const APPROACH_ACCEL = 4;
/** Sidestep speed toward a new lateral offset (m/s). */
const SIDE_SPEED = 0.45;
/** The lateral offset turns with the path over this radius (m). */
const OFFSET_TURN_RADIUS = 1.6;
/**
 * The body heads for a point this far ahead on the path (s × speed, LEAD_MIN..MAX m): corners are
 * walked round in a curve instead of turned on the spot. Its pace is the path's, scaled by
 * (distance to that point ÷ lead), at most PURSUIT_MAX (making up a lag).
 */
const LEAD_TIME = 0.6;
const LEAD_MIN = 0.3;
const LEAD_MAX = 1.6;
const PURSUIT_MAX = 1.25;
/** Feet follow the probed ground at this rate (1/s): kerbs are stepped down, not dropped. */
const GROUND_RATE = 12;
/** Ground hits higher than this above the sidewalk line are inside or on top of something. */
const GROUND_ABOVE = 0.6;
/** Kerb drop in the middle of a crosswalk (m) where no ground collider tells better. */
const KERB = 0.15;
/** Vehicles slower than this (m/s) are walked round; people look for them every so many ticks. */
const CAR_STANDS = 1.2;
export const CAR_LOOK_TICKS = 8;
/** How near they notice one, from its ends (m). */
const CAR_NOTICE = 3.5;
/** On a detour the path runs ahead of the body by at most this much (m). */
const DETOUR_LEASH = 5;
/** The path is searched this far ahead for the place where it comes out behind a vehicle (m). */
const DETOUR_AHEAD = 14;

const POINT = emptyLinkPoint();
const LEAD = emptyLinkPoint();

/** The player, as the people on the street see them. */
export interface CrowdPlayer {
  x: number;
  z: number;
  vx: number;
  vz: number;
  speed: number;
  onFoot: boolean;
}

export interface SteeringDeps {
  nav: SidewalkNav;
  /** Where the furniture on the sidewalks lets people walk. */
  walkingLine: WalkingLine;
  vehicles: VehicleManager;
  nearby: Nearby;
  physics: PhysicsWorld;
  transforms: TransformStore;
  /** The pedestrian behind a person, if they belong to the crowd. */
  pedestrianOf: (npc: NpcCharacter) => Pedestrian | undefined;
}

/**
 * How the body of a pedestrian follows its path. Motion is continuous: speeds change with limited acceleration, the
 * lateral offset turns smoothly through bends, the body never jumps to its path point (it walks back to it), heights
 * follow the probed ground smoothly, and the walk animation gets the speed actually moved.
 */
export class Steering {
  /** Fixed steps so far (the ground is probed in turns). */
  tick = 0;
  private readonly people: NpcCharacter[] = [];
  private readonly hit = createRayHit();
  private readonly local = { x: 0, y: 0, z: 0 };
  /** The place on a link that `leadPoint` found. */
  private readonly ahead = { a: 0, b: 0, s: 0 };
  private readonly way = { x: 0, z: 0 };
  private readonly cars = new WeakMap<VehicleInstance, StandingCar>();

  constructor(private readonly deps: SteeringDeps) {}

  /** Lateral stepping and slowing for people (and the player) ahead; returns a speed factor. */
  avoidance(p: Pedestrian, player: CrowdPlayer | null, fx: number, fz: number): number {
    let factor = 1;
    let push = 0;
    const consider = (ox: number, oz: number, ovx: number, ovz: number): void => {
      const rx = ox - p.pos.x;
      const rz = oz - p.pos.z;
      const ahead = rx * fx + rz * fz;
      const lateral = rx * -fz + rz * fx; // + = to my right
      if (ahead < -0.4 || ahead > 2.2 || Math.abs(lateral) > 1.1) return;
      const oncoming = ovx * fx + ovz * fz < -0.3;
      // Step to the side away from them (oncoming people pass on the right).
      push += oncoming ? -0.6 : lateral > 0 ? -0.5 : 0.5;
      if (ahead > 0 && Math.abs(lateral) < 0.65) factor = Math.min(factor, ahead < 0.9 ? 0.25 : 0.6);
    };
    for (const npc of this.deps.nearby.peopleWithin(p.pos.x, p.pos.z, 2.4, this.people)) {
      if (npc === p.npc) continue;
      const o = this.deps.pedestrianOf(npc);
      // Companions walk beside each other.
      if (o && (o === p.leader || o.leader === p)) continue;
      const { position, velocity } = npc.motor;
      consider(position.x, position.z, velocity.x, velocity.z);
    }
    if (player?.onFoot) {
      consider(player.x, player.z, player.vx, player.vz);
      const d2 = (player.x - p.pos.x) ** 2 + (player.z - p.pos.z) ** 2;
      // Bumped by a sprinting player: a startled flinch.
      if (d2 < 0.6 && player.speed > 4.5) p.npc.animator.flinch(0.6);
    }
    if (p.leader) p.sideTarget = clamp(p.leader.side + 0.75, -MAX_SIDE, MAX_SIDE);
    else if (push !== 0) p.sideTarget = clamp(p.side + push, -MAX_SIDE, MAX_SIDE);
    return factor;
  }

  /** Comes to a quick stop along the current link (no further than its end), facing (faceX, faceZ). */
  coast(p: Pedestrian, dt: number, faceX: number, faceZ: number): void {
    p.curSpeed = approach(p.curSpeed, 0, STARTLE_DECEL * dt);
    if (p.path.length >= 2 && p.index < p.path.length - 1 && !p.rejoining) {
      const len = this.deps.nav.linkLength(p.path[p.index], p.path[p.index + 1]);
      p.along = Math.min(len, p.along + p.curSpeed * dt);
    }
    this.place(p, p.curSpeed, dt, faceX, faceZ);
  }

  /** Stands where they are (a stop as brisk as it takes), facing (faceX, faceZ). */
  stand(p: Pedestrian, dt: number, faceX: number, faceZ: number): void {
    p.curSpeed = 0;
    this.brake(p, dt, faceX, faceZ);
  }

  /** Straight to a place off the path, round a vehicle that stands in the way. */
  approach(p: Pedestrian, x: number, z: number, pace: number, dt: number): void {
    p.goal.x = x;
    p.goal.z = z;
    p.car?.wayRound(p.pos.x, p.pos.y, p.pos.z, p.goal);
    const rx = p.goal.x - p.pos.x;
    const rz = p.goal.z - p.pos.z;
    const d = Math.hypot(rx, rz);
    const want = Math.min(p.npc.injury.slowed(pace), Math.sqrt(4 * d));
    p.curSpeed = approach(p.curSpeed, want, APPROACH_ACCEL * dt);
    const k = d > 1e-6 ? Math.min(1, (p.curSpeed * dt) / d) : 0;
    this.moveBody(p, p.pos.x + rx * k, p.pos.z + rz * k, dt, rx, rz);
  }

  /** They are there from now on, wherever they were (nobody sees it). */
  putDown(p: Pedestrian, x: number, z: number, yaw: number): void {
    if (this.deps.physics.castRay(x, p.navY + 1.2, z, 0, -1, 0, 2.6, this.hit, GROUND))
      p.groundOffset = p.groundTarget = this.hit.y - p.navY;
    p.pos.x = x;
    p.pos.y = p.navY + p.groundOffset;
    p.pos.z = z;
    p.yaw = yaw;
    p.vx = p.vz = p.curSpeed = 0;
    p.npc.placeAt(x, p.pos.y, z, yaw, this.deps.transforms);
  }

  /** Moves along the present link, whichever way leads along (dx, dz), and faces the other way. */
  slide(p: Pedestrian, dx: number, dz: number, pace: number, dt: number): void {
    if (p.path.length < 2 || p.index >= p.path.length - 1) {
      this.stand(p, dt, -dx, -dz);
      return;
    }
    const nav = this.deps.nav;
    const a = p.path[p.index];
    const b = p.path[p.index + 1];
    const len = nav.linkLength(a, b);
    nav.linkPoint(a, b, p.along, POINT);
    if (!p.offSet) {
      p.offX = POINT.dx;
      p.offZ = POINT.dz;
      p.offSet = true;
    }
    const way = POINT.dx * dx + POINT.dz * dz >= 0 ? 1 : -1;
    p.curSpeed = approach(p.curSpeed, pace, APPROACH_ACCEL * dt);
    p.along = clamp(p.along + way * p.curSpeed * dt, 0, len);
    const s = clamp(p.along + way * LEAD_MIN, 0, len);
    nav.linkPoint(a, b, s, POINT);
    const side = (p.line = this.deps.walkingLine.sideAt(a, b, s, p.side * p.sideScale, pace, p.line));
    const rx = POINT.x - p.offZ * side - p.pos.x;
    const rz = POINT.z + p.offX * side - p.pos.z;
    const d = Math.hypot(rx, rz);
    const k = d > 1e-6 ? Math.min(1, (p.curSpeed * dt) / d) : 0;
    this.setNavY(p, POINT.y);
    this.moveBody(p, p.pos.x + rx * k, p.pos.z + rz * k, dt, -dx, -dz);
  }

  /**
   * Moves the pedestrian along its path: the body heads for the path point a little ahead of its
   * place (`along` plus the lateral offset) at `speed` — exactly along the path on a straight, in a
   * curve round corners, a little faster while it lags — so it never jumps. Its height is the
   * sidewalk line plus the smoothly followed ground probe. Facing follows the motion (or turns to
   * face (faceX, faceZ)); the animation gets the speed moved.
   */
  place(p: Pedestrian, speed: number, dt: number, faceX?: number, faceZ?: number): void {
    const nav = this.deps.nav;
    // Where the body heads this tick, and how far it lags behind the point it follows.
    let tx = p.pos.x;
    let tz = p.pos.z;
    let gap = 0;
    if (p.path.length >= 2 && p.index < p.path.length - 1) {
      const a = p.path[p.index];
      const b = p.path[p.index + 1];
      const len = nav.linkLength(a, b);
      nav.linkPoint(a, b, p.along, POINT);
      if (!p.offSet) {
        p.offX = POINT.dx;
        p.offZ = POINT.dz;
        p.offSet = true;
      } else turnOffset(p, POINT.dx, POINT.dz, (speed * dt) / OFFSET_TURN_RADIUS);
      p.side += clamp(p.sideTarget - p.side, -SIDE_SPEED * dt, SIDE_SPEED * dt);
      const crossing = p.crossing >= 0;
      p.sideScale += ((crossing ? 0.5 : 1) - p.sideScale) * Math.min(1, dt * 1.5);
      // Pure pursuit of the point `lead` ahead (the place itself at the very end of the route).
      const lead = this.aim(p, speed);
      const rx = p.goal.x - p.pos.x;
      const rz = p.goal.z - p.pos.z;
      const rl = Math.hypot(rx, rz);
      let pace = lead > 0.02 ? clamp(rl / lead, 0, PURSUIT_MAX) : PURSUIT_MAX;
      if (p.detour) {
        pace = 1;
        gap = Math.max(0, Math.hypot(POINT.x - p.pos.x, POINT.z - p.pos.z) - DETOUR_LEASH);
      } else gap = Math.max(0, rl - lead);
      const stride = Math.min(rl, speed * dt * pace);
      if (rl > 1e-6) {
        tx = p.pos.x + (rx / rl) * stride;
        tz = p.pos.z + (rz / rl) * stride;
      }
      const t = len > 0 ? p.along / len : 0;
      p.atNode = p.along < AT_NODE || p.along > len - AT_NODE;
      const dip = crossing ? KERB * smoothstep(0.1, 0.3, t) * (1 - smoothstep(0.7, 0.9, t)) : 0;
      this.setNavY(p, POINT.y - dip);
    }
    p.railGap = gap;
    this.moveBody(p, tx, tz, dt, faceX, faceZ);
  }

  /**
   * The point the body follows at path speed `speed` (into `goal`): `lead` metres ahead of its
   * place, with the lateral offset (the place itself at the very end of the route), or the way round
   * a standing vehicle. Leaves the place's path point in POINT and returns the lead.
   */
  aim(p: Pedestrian, speed: number): number {
    p.detour = false;
    if (p.path.length < 2 || p.index >= p.path.length - 1) {
      p.goal.x = p.pos.x;
      p.goal.z = p.pos.z;
      return 0;
    }
    this.deps.nav.linkPoint(p.path[p.index], p.path[p.index + 1], p.along, POINT);
    const lead = this.leadPoint(p, clamp(speed * LEAD_TIME, LEAD_MIN, LEAD_MAX));
    const at = lead > 0.02 ? LEAD : POINT;
    const { a, b, s } = this.ahead;
    const wants = p.side * p.sideScale;
    const side = (p.line = this.deps.walkingLine.sideAt(a, b, s, wants, speed, p.line, lead));
    p.goal.x = at.x - p.offZ * side;
    p.goal.z = at.z + p.offX * side;
    if (p.car) p.detour = this.roundCar(p, p.car, side, lead);
    return lead;
  }

  /** Changes `goal` when a standing vehicle is on it or in the way there. Returns whether it is. */
  private roundCar(p: Pedestrian, car: StandingCar, side: number, lead: number): boolean {
    const { goal } = p;
    let covered = false;
    while (car.covers(goal.x, goal.z)) {
      covered = true;
      // On to where the path comes out behind it; when it ends there, they stay in front.
      lead++;
      if (lead > DETOUR_AHEAD || this.leadPoint(p, lead) < lead - 0.01) {
        goal.x = p.pos.x;
        goal.z = p.pos.z;
        return true;
      }
      goal.x = LEAD.x - p.offZ * side;
      goal.z = LEAD.z + p.offX * side;
    }
    return car.wayRound(p.pos.x, p.pos.y, p.pos.z, goal) || covered;
  }

  /** Everybody learns about the vehicle that stands next to them. */
  noticeCars(peds: readonly Pedestrian[]): void {
    for (const p of peds) p.car = null;
    for (const v of this.deps.vehicles.vehicles) {
      if (v.sim.speed > CAR_STANDS || v.def.kind === 'boat') continue;
      const { x, z } = v.sim.body.translation(this.local);
      this.deps.nearby.peopleWithin(x, z, v.def.length / 2 + CAR_NOTICE, this.people);
      if (this.people.length === 0) continue;
      let car = this.cars.get(v);
      if (!car) {
        car = new StandingCar(v, this.deps.physics);
        this.cars.set(v, car);
      }
      car.look();
      for (const npc of this.people) {
        const p = this.deps.pedestrianOf(npc);
        if (p && (!p.car || car.distance2(p.pos.x, p.pos.z) < p.car.distance2(p.pos.x, p.pos.z))) p.car = car;
      }
    }
  }

  /** Slows the body's own motion to a stop (startled: briskly), turning toward (faceX, faceZ). */
  brake(p: Pedestrian, dt: number, faceX: number, faceZ: number): void {
    const v = Math.hypot(p.vx, p.vz);
    const k = v > 1e-6 ? Math.max(0, v - STARTLE_DECEL * dt) / v : 0;
    this.moveBody(p, p.pos.x + p.vx * k * dt, p.pos.z + p.vz * k * dt, dt, faceX, faceZ);
  }

  /**
   * The path point `lead` metres ahead of the pedestrian's place (into LEAD), on later links when
   * need be. Returns the lead found: less near the end of the route.
   */
  leadPoint(p: Pedestrian, lead: number): number {
    const nav = this.deps.nav;
    let s = p.along + lead;
    for (let i = p.index; i < p.path.length - 1; i++) {
      const a = p.path[i];
      const b = p.path[i + 1];
      const len = nav.linkLength(a, b);
      if (s <= len || i + 2 >= p.path.length || i >= p.index + 2) {
        const at = Math.min(s, len);
        nav.linkPoint(a, b, at, LEAD);
        this.ahead.a = a;
        this.ahead.b = b;
        this.ahead.s = at;
        return lead - (s - at);
      }
      s -= len;
    }
    return 0;
  }

  /**
   * Nobody walks into anything solid: the step to (tx, tz) goes past what is in the way, or as far as there is room
   * (into `way`). Whoever is inside something already may leave it.
   */
  private lookOut(p: Pedestrian, tx: number, tz: number): void {
    const { way } = this;
    way.x = tx;
    way.z = tz;
    const dx = tx - p.pos.x;
    const dz = tz - p.pos.z;
    const step = Math.hypot(dx, dz);
    if (step < 1e-4) return;
    const free = this.freeTo(p, dx / step, dz / step, step);
    if (free >= step) return;
    if (
      free <= 0 &&
      this.deps.physics.overlapsSphere(p.pos.x, p.pos.y + FEEL.height, p.pos.z, FEEL.radius, SOLID)
    )
      return;
    p.blocked = true;
    for (const angle of PAST)
      for (const turn of [p.turnsTo, -p.turnsTo]) {
        const c = Math.cos(angle * turn);
        const s = Math.sin(angle * turn);
        const ux = (dx * c - dz * s) / step;
        const uz = (dx * s + dz * c) / step;
        if (this.freeTo(p, ux, uz, step) < step) continue;
        p.turnsTo = turn;
        way.x = p.pos.x + ux * step;
        way.z = p.pos.z + uz * step;
        return;
      }
    way.x = p.pos.x + (dx / step) * free;
    way.z = p.pos.z + (dz / step) * free;
  }

  /** How far somebody can go along the unit vector (ux, uz), at most `distance` (m). */
  freeTo(p: Pedestrian, ux: number, uz: number, distance: number): number {
    const { height, radius, gap } = FEEL;
    const { x, y, z } = p.pos;
    const free = this.deps.physics.castSphere(x, y + height, z, ux, 0, uz, radius, distance + gap, SOLID);
    return Math.max(0, free - gap);
  }

  /** Sets the sidewalk height under the pedestrian; a jump (new route, adopted) keeps the body height. */
  setNavY(p: Pedestrian, y: number): void {
    const jump = y - p.navY;
    if (Math.abs(jump) > 0.05) {
      p.groundOffset -= jump;
      p.groundTarget -= jump;
    }
    p.navY = y;
  }

  /**
   * Moves the body toward (tx, tz) — its velocity changes by at most `accel` m/s² whatever asked for
   * the move, so it never snaps — then sets the ground height, facing and the NPC itself.
   */
  moveBody(
    p: Pedestrian,
    tx: number,
    tz: number,
    dt: number,
    faceX?: number,
    faceZ?: number,
    accel = p.state === 'walk' ? CALM_ACCEL : p.state === 'busy' ? EASY_ACCEL : BODY_ACCEL,
  ): void {
    let x = tx;
    let z = tz;
    // Their line keeps clear of things; off it, and beside furniture at a corner, they look where they go.
    p.blocked = false;
    const off = p.rejoining || p.detour || p.state === 'evade' || p.state === 'react' || p.state === 'busy';
    // Onto a seat and off it nothing is in the way.
    const careful = !p.perch && (off || (p.atNode && this.deps.walkingLine.closeTo(tx, p.pos.y, tz)));
    if (careful) {
      this.lookOut(p, tx, tz);
      ({ x, z } = this.way);
      tx = x;
      tz = z;
    }
    if (dt > 0) {
      const dvx = (tx - p.pos.x) / dt - p.vx;
      const dvz = (tz - p.pos.z) / dt - p.vz;
      const dv = Math.hypot(dvx, dvz);
      const max = accel * dt;
      if (dv > max) {
        x = p.pos.x + (p.vx + (dvx * max) / dv) * dt;
        z = p.pos.z + (p.vz + (dvz * max) / dv) * dt;
      }
      if (careful) {
        // Whoever cannot stop in time is stopped by it.
        this.lookOut(p, x, z);
        ({ x, z } = this.way);
      }
    }
    if (
      p.probeThisTick(this.tick) &&
      this.deps.physics.castRay(x, p.navY + 1.2, z, 0, -1, 0, 2.6, this.hit, GROUND) &&
      this.hit.y < p.navY + GROUND_ABOVE
    ) {
      p.groundTarget = this.hit.y - p.navY;
      p.npc.motor.standOn(this.hit.nx, this.hit.ny, this.hit.nz);
    }
    p.groundOffset += (p.groundTarget - p.groundOffset) * Math.min(1, dt * GROUND_RATE);
    const y = p.navY + p.groundOffset;
    p.vx = dt > 0 ? (x - p.pos.x) / dt : 0;
    p.vz = dt > 0 ? (z - p.pos.z) / dt : 0;
    const moved = Math.hypot(p.vx, p.vz);
    p.pos.x = x;
    p.pos.y = y;
    p.pos.z = z;
    let yaw = p.yaw;
    if (faceX !== undefined && faceZ !== undefined && (faceX !== 0 || faceZ !== 0))
      yaw = Math.atan2(faceX, faceZ);
    else if (moved > 0.15) yaw = Math.atan2(p.vx, p.vz);
    p.yaw = turnSmooth(p.yaw, yaw, dt);
    p.npc.moveTo(x, y, z, p.yaw, moved, dt, this.deps.transforms);
  }
}

/** Turns the pedestrian's offset direction toward (dx, dz) by at most `maxAngle` radians. */
function turnOffset(p: Pedestrian, dx: number, dz: number, maxAngle: number): void {
  const cross = p.offX * dz - p.offZ * dx;
  const dot = p.offX * dx + p.offZ * dz;
  const angle = Math.atan2(cross, dot);
  if (Math.abs(angle) <= maxAngle) {
    p.offX = dx;
    p.offZ = dz;
    return;
  }
  const step = angle > 0 ? maxAngle : -maxAngle;
  const c = Math.cos(step);
  const s = Math.sin(step);
  const x = p.offX * c - p.offZ * s;
  const z = p.offX * s + p.offZ * c;
  const len = Math.hypot(x, z) || 1;
  p.offX = x / len;
  p.offZ = z / len;
}

/** Eases a heading toward `target` (rate-limited), the way people turn. */
function turnSmooth(current: number, target: number, dt: number): number {
  const d = wrapAngle(target - current);
  const step = clamp(d * Math.min(1, dt * 9), -7 * dt, 7 * dt);
  return wrapAngle(current + step);
}
