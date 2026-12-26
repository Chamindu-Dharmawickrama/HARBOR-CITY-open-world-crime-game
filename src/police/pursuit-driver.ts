import type { Collider } from '@dimforge/rapier3d-compat';
import { BackOut } from '../ai/traffic/back-out';
import { bodyForward } from '../ai/traffic/physics-driver';
import { clamp } from '../core/math';
import { Group, membershipOf } from '../physics/collision-groups';
import { steeringLimit } from '../vehicles/physics/chassis';
import type { RaycastVehicle } from '../vehicles/sim/raycast-vehicle';
import type { VehicleManager } from '../vehicles/vehicle-manager';
import { emptyLocation, type LaneRouter, RouteFollower } from './lane-router';

export const PURSUIT = {
  /** Cornering acceleration planned for on lane routes, on a dry road (m/s²). */
  lateralAccel: 7.5,
  /** Planned braking, on a dry road (m/s²). */
  brakeDecel: 6.5,
  /** Bends are looked for as far ahead as it takes to brake for them, and this much farther (m). */
  bendsAhead: 15,
  /** Within this distance and in sight the target is chased directly, off the lanes (m). */
  directRange: 55,
  /** Always direct this close, seen or not. */
  closeRange: 16,
  /** Re-plan when the goal moved this far from the planned one (m), or after this long (s). */
  replanDistance: 18,
  replanTime: 3,
  /** PIT: the tap lasts this long, then this long before trying again (s). */
  pitTap: 1,
  pitCooldown: 3.5,
  /** It means to get on when it wants to drive faster than this (m/s). */
  meansTo: 3,
  /** It stops this far before an obstacle, and counts as blocked within this distance (m). */
  gap: 2.5,
  blocked: 3.5,
  /** With a flat tyre: no faster than this (m/s), and with this much less grip for each, two at most. */
  flatSpeed: 20,
  flatGrip: 0.25,
  /**
   * Round an obstacle: along a line this far to its side, farther with every try (m), looking this far ahead (m) and
   * until past its front by this much (m); slowly (m/s), closer to it than usual (m), and not for longer than this (s).
   */
  roundAhead: 4.5,
  pastFront: 4,
  beside: 2.1,
  wider: 0.8,
  roundSpeed: 6,
  roundGap: 0.7,
  roundTime: 8,
} as const;

export type PursuitOrderKind = 'goto' | 'chase' | 'stop';

/** What the police manager wants a car to do this tick. */
export interface PursuitOrders {
  kind: PursuitOrderKind;
  /** Goal (goto) or the target's position (chase). */
  x: number;
  z: number;
  /** Target velocity and heading (chase). */
  vx: number;
  vz: number;
  fx: number;
  fz: number;
  /** The target drives (vs on foot), and its size. */
  inVehicle: boolean;
  length: number;
  width: number;
  /** The target is seen: it may be chased off the lanes. */
  visible: boolean;
  /** Tactics against a driving target. */
  pit: boolean;
  /** 0 = chase, 1 = get in front (boxing), 2 = ride alongside. */
  boxRole: 0 | 1 | 2;
  ram: boolean;
  /** Chase: stop this far from a target on foot or standing still (m). */
  stopDistance: number;
  /** Speed cap (m/s) and arrival speed for goto. */
  maxSpeed: number;
}

export function emptyOrders(): PursuitOrders {
  return {
    kind: 'stop',
    x: 0,
    z: 0,
    vx: 0,
    vz: 0,
    fx: 0,
    fz: 1,
    inVehicle: false,
    length: 0,
    width: 0,
    visible: false,
    pit: false,
    boxRole: 0,
    ram: false,
    stopDistance: 10,
    maxSpeed: 40,
  };
}

/** What the sensor found, for the driver. */
export interface Sensed {
  /** How long the driver waits for it to go away (s) before they back out and drive round it. */
  patience: number;
}

/** Cars with somebody at the wheel mostly drive on (s). */
const DRIVES_ON = 12;

/** How long to wait for what stands in the way: people walk on, things and empty cars do not. */
export function patienceWith(collider: Collider | null, vehicles: VehicleManager): number {
  if (!collider) return 0;
  if (membershipOf(collider.collisionGroups()) & Group.CHARACTER) return Infinity;
  const body = collider.parent();
  const v = body ? vehicles.byBody(body.handle) : undefined;
  if (!v || v.driver === 'none' || v.wrecked || v.attitude !== 'wheels') return 0;
  return v.driver === 'player' ? Infinity : DRIVES_ON;
}

/** Free distance in a direction from a point of the car (m) ignoring the chase target; `max` when clear. */
export type AheadSensor = (
  x: number,
  y: number,
  z: number,
  dx: number,
  dz: number,
  halfWidth: number,
  max: number,
  sensed: Sensed,
) => number;

export type DriveState = 'idle' | 'route' | 'direct' | 'pit' | 'reverse' | 'stopped';

const fwd = { x: 0, z: 1 };

/**
 * Drives one police vehicle (raycast physics) from orders: shortest-time lane routes to a goal
 * (planned with A*, followed by pure pursuit with corner-speed planning), direct pursuit of a
 * target in sight with a lead on its velocity, PIT taps on the rear quarter of a driving target,
 * boxing positions, ramming, stopping short of a target on foot, braking for obstacles and backing
 * out when stuck. Lights and the siren are up to the caller.
 */
export class PursuitDriver {
  state: DriveState = 'idle';
  /** Lane route follower (null without a road network: goals are driven to directly). */
  readonly follower: RouteFollower | null;
  /** PIT taps started (tests / probes). */
  pits = 0;
  private readonly route: number[] = [];
  private readonly loc = emptyLocation();
  private readonly goalLoc = emptyLocation();
  private readonly aim = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
  private readonly planned = { x: Infinity, z: Infinity };
  private planTimer = 0;
  /** How far the vehicle is from its route (m; tests). */
  off = Infinity;
  /** Backing out when something is in the way; then round it, along a line beside it. */
  readonly out = new BackOut();
  private readonly sensed: Sensed = { patience: 0 };
  private readonly round = { x: 0, z: 0, fx: 0, fz: 1, length: 0, time: 0 };
  private room = 0;
  private pitTimer = 0;
  private pitCool = 0;
  private side = 1;
  private senseTimer = 0;
  private free = Infinity;
  private lastSteer = 0;

  constructor(
    readonly vehicle: RaycastVehicle,
    private readonly router: LaneRouter | null,
    private readonly ahead: AheadSensor,
  ) {
    this.follower = router ? new RouteFollower(router.net) : null;
  }

  /** One fixed step: writes the vehicle controls. */
  drive(dt: number, o: PursuitOrders): void {
    const v = this.vehicle;
    const c = v.controls;
    const body = v.body;
    const p = body.translation();
    bodyForward(body.rotation(), fwd);
    const speed = v.telemetry.forwardSpeed;
    // All distances and speeds are planned with the grip there is.
    const grip = Math.min(1, v.roadGrip) * (1 - PURSUIT.flatGrip * Math.min(2, v.flats));
    c.handbrake = false;
    this.planTimer -= dt;
    this.pitCool = Math.max(0, this.pitCool - dt);
    c.wantsOn = o.kind !== 'stop' || this.out.active;
    this.senseTimer -= dt;
    if (this.out.active) {
      if (this.senseTimer <= 0) {
        this.senseTimer = 0.1;
        this.room = this.look(p, -1, 8, 0);
      }
      if (this.out.step(dt, speed, this.room)) {
        this.state = 'reverse';
        c.allowReverse = true;
        c.throttle = 0;
        c.brake = 1;
        c.steer = this.out.steer;
        return;
      }
      this.senseTimer = 0;
    }
    c.allowReverse = false;
    if (o.kind === 'stop') {
      this.state = 'stopped';
      this.hold(c, speed, 0);
      c.steer = 0;
      return;
    }
    // Obstacles ahead (sensed ten times a second).
    if (this.senseTimer <= 0) {
      this.senseTimer = 0.1;
      const reach = 4 + (speed * speed) / (2 * PURSUIT.brakeDecel * grip) + speed * 0.4;
      this.free = this.look(p, 1, reach, 0);
      if (this.free >= reach) this.free = Infinity;
    }
    let aimX: number;
    let aimZ: number;
    let desired: number;
    const tx = o.x - p.x;
    const tz = o.z - p.z;
    const d = Math.hypot(tx, tz);
    const direct = o.kind === 'chase' && (d < PURSUIT.closeRange || (o.visible && d < PURSUIT.directRange));
    if (direct) {
      this.follower?.clear();
      const vt = Math.hypot(o.vx, o.vz);
      const lead = clamp(d / Math.max(12, Math.abs(speed) + 4), 0, 1.6);
      aimX = o.x + o.vx * lead;
      aimZ = o.z + o.vz * lead;
      const moving = o.inVehicle && vt > 3;
      if (!moving) {
        // On foot or stopped: pull up short of it.
        this.state = 'direct';
        const gap = Math.max(0, d - o.stopDistance);
        desired = o.ram ? o.maxSpeed : Math.sqrt(2 * 4.5 * grip * gap);
      } else {
        this.state = 'direct';
        // Right of the target's travel, and where we are relative to it.
        const rx = -o.fz;
        const rz = o.fx;
        const along = -tx * o.fx + -tz * o.fz;
        const lateral = -tx * rx + -tz * rz;
        if (this.pitTimer <= 0 && Math.abs(lateral) > 0.5) this.side = lateral > 0 ? 1 : -1;
        const halfGap = o.width / 2 + v.def.width / 2 + 0.45;
        desired = vt + clamp((d - 7) * 0.6, -4, 12);
        if (o.ram) {
          desired = Math.max(desired, vt + 8);
        } else if (o.boxRole === 1 && vt < 18) {
          // Get in front of it and ease off (it has to slow down or hit us).
          aimX = o.x + o.fx * (o.length + 9) + o.vx * lead;
          aimZ = o.z + o.fz * (o.length + 9) + o.vz * lead;
          desired = along > o.length ? Math.max(0, vt - 3) : vt + 9;
        } else if (o.boxRole === 2 && vt < 18) {
          aimX = o.x - rx * this.side * halfGap + o.fx * 1.5 + o.vx * lead;
          aimZ = o.z - rz * this.side * halfGap + o.fz * 1.5 + o.vz * lead;
          desired = vt + clamp(-along * 0.8 + 1.5, -4, 8);
        } else if (o.pit && vt > 7) {
          // Line the front bumper up with its rear wheel, beside it, then turn into it.
          const front = v.def.length / 2 - v.def.rearOverhang;
          const rearAxle = o.length * 0.32;
          const fxu = p.x + fwd.x * front;
          const fzu = p.z + fwd.z * front;
          const bx = o.x - o.fx * rearAxle;
          const bz = o.z - o.fz * rearAxle;
          const offAlong = (fxu - bx) * o.fx + (fzu - bz) * o.fz;
          const offSide = (fxu - bx) * rx + (fzu - bz) * rz;
          const headingDot = fwd.x * o.fx + fwd.z * o.fz;
          if (this.pitTimer > 0) {
            this.pitTimer -= dt;
            this.state = 'pit';
            // Into its rear quarter, a little faster than it.
            aimX = bx - rx * this.side * 1.6 + o.fx * 1.2;
            aimZ = bz - rz * this.side * 1.6 + o.fz * 1.2;
            desired = vt + 4.5;
            if (this.pitTimer <= 0) this.pitCool = PURSUIT.pitCooldown;
          } else {
            aimX = bx + rx * this.side * halfGap + o.vx * 0.25;
            aimZ = bz + rz * this.side * halfGap + o.vz * 0.25;
            desired = vt + clamp(-offAlong * 1.1, -5, 10);
            if (
              this.pitCool <= 0 &&
              Math.abs(offAlong) < 1.1 &&
              Math.abs(offSide) < halfGap + 0.8 &&
              Math.sign(offSide) === this.side &&
              headingDot > 0.93
            ) {
              this.pitTimer = PURSUIT.pitTap;
              this.pits++;
            }
          }
        }
      }
    } else {
      // On the lanes toward the goal.
      this.state = 'route';
      this.ensureRoute(p.x, p.z, o.x, o.z, fwd.x, fwd.z, o.kind === 'chase');
      const f = this.follower;
      if (f?.active) {
        this.off = f.track(p.x, p.z);
        if (this.off > 10) this.planTimer = 0;
        const ld = Math.max(5, Math.min(18, 4 + 0.6 * Math.abs(speed)));
        f.lookahead(ld - v.def.wheelbase / 2, this.aim);
        aimX = this.aim.x;
        aimZ = this.aim.z;
        const remaining = f.remaining + (o.kind === 'chase' ? 30 : 0);
        desired = Math.min(
          f.cornerSpeed(
            PURSUIT.bendsAhead + (speed * speed) / (2 * PURSUIT.brakeDecel * grip),
            PURSUIT.lateralAccel * grip,
            PURSUIT.brakeDecel * grip,
            o.maxSpeed,
          ),
          Math.sqrt(2 * PURSUIT.brakeDecel * grip * Math.max(0, remaining - 4)) + 2,
        );
      } else {
        aimX = o.x;
        aimZ = o.z;
        desired = Math.min(o.maxSpeed, Math.sqrt(2 * 4 * grip * Math.max(0, d - 4)));
      }
    }
    desired = Math.min(desired, o.maxSpeed, v.flats > 0 ? PURSUIT.flatSpeed : Infinity);
    const wants = desired > PURSUIT.meansTo;
    const round = this.passing(dt, p);
    if (round) {
      aimX = this.aim.x;
      aimZ = this.aim.z;
      desired = Math.min(desired, PURSUIT.roundSpeed);
    }
    // Something in the way (not the target): brake for it.
    const yields = this.state !== 'pit' && !(direct && o.ram);
    if (yields) {
      const room = Math.max(0, this.free - (round ? PURSUIT.roundGap : PURSUIT.gap));
      desired = Math.min(desired, Math.sqrt(2 * 7 * grip * room));
    }
    this.steerAt(aimX, aimZ, p.x, p.z, speed);
    this.hold(c, speed, desired);
    if (this.state === 'pit') {
      // Commit to the turn-in.
      const min = 0.8;
      if (Math.abs(c.steer) < min) c.steer = (c.steer >= 0 ? 1 : -1) * min;
    }
    // Against something or before something that stays there: back out, and round it.
    const blocked = yields && this.free < PURSUIT.blocked;
    if (this.out.watch(dt, p.x, p.z, speed, wants, blocked, this.sensed.patience)) this.backOut(p, blocked);
    c.wantsOn = wants && !this.out.waiting;
  }

  /** Free metres before (`way` 1) or behind (−1) the car, `aside` metres to the right of it. */
  private look(p: { x: number; y: number; z: number }, way: 1 | -1, reach: number, aside: number): number {
    const { length, rearOverhang, wheelbase, width } = this.vehicle.def;
    const end = way > 0 ? length / 2 - rearOverhang : -(wheelbase / 2 + rearOverhang);
    this.sensed.patience = 0;
    return this.ahead(
      p.x + fwd.x * end - fwd.z * aside,
      p.y,
      p.z + fwd.z * end + fwd.x * aside,
      fwd.x * way,
      fwd.z * way,
      width / 2,
      reach,
      this.sensed,
    );
  }

  private backOut(p: { x: number; y: number; z: number }, blocked: boolean): void {
    const { out, round, vehicle } = this;
    // The nose goes where the wheels wanted to go …
    let side = Math.sign(this.lastSteer) || 1;
    if (blocked) {
      // … or to the side of the obstacle where there is more room; the other one next time.
      const { length, rearOverhang, width } = vehicle.def;
      const beside = width / 2 + PURSUIT.beside + PURSUIT.wider * out.tries;
      const [left, right] = [this.look(p, 1, 9, -beside), this.look(p, 1, 9, beside)];
      side = right > left ? 1 : -1;
      if (out.tries % 2 === 1) side = -this.side;
      this.side = side;
      round.fx = fwd.x;
      round.fz = fwd.z;
      round.x = p.x - fwd.z * side * beside;
      round.z = p.z + fwd.x * side * beside;
      round.length = length / 2 - rearOverhang + this.free + PURSUIT.pastFront;
      round.time = PURSUIT.roundTime;
    }
    out.start(p.x, p.z, side);
    this.room = Infinity;
    this.senseTimer = 0;
    this.planTimer = 0;
  }

  /** Where to steer on the way round an obstacle (`aim`); false once it is behind. */
  private passing(dt: number, p: { x: number; z: number }): boolean {
    const r = this.round;
    if (r.time <= 0) return false;
    r.time -= dt;
    const along = (p.x - r.x) * r.fx + (p.z - r.z) * r.fz;
    if (along > r.length) r.time = 0;
    this.aim.x = r.x + r.fx * (along + PURSUIT.roundAhead);
    this.aim.z = r.z + r.fz * (along + PURSUIT.roundAhead);
    return r.time > 0;
  }

  /** Backs straight up for a while (s), whatever the orders say. */
  backUp(seconds: number): void {
    this.out.back(seconds);
  }

  /** Drops the route (new orders elsewhere). */
  reset(): void {
    this.follower?.clear();
    this.planned.x = Infinity;
    this.planTimer = 0;
    this.pitTimer = 0;
    this.round.time = 0;
    this.out.stop();
  }

  /** Someone chased may be on either side of the road (`chase`); a trip ends on the goal's own lane. */
  private ensureRoute(
    x: number,
    z: number,
    gx: number,
    gz: number,
    hx: number,
    hz: number,
    chase: boolean,
  ): void {
    const f = this.follower;
    const router = this.router;
    if (!f || !router) return;
    const moved = Math.hypot(gx - this.planned.x, gz - this.planned.z);
    if (f.active && moved < PURSUIT.replanDistance && this.planTimer > 0) return;
    if (this.planTimer > 0 && !f.active && moved < PURSUIT.replanDistance) return;
    this.planTimer = PURSUIT.replanTime;
    this.planned.x = gx;
    this.planned.z = gz;
    if (chase && router.plan(x, z, hx, hz, gx, gz, 60, this.route, this.loc, this.goalLoc, 5000, Infinity)) {
      f.set(this.route, this.loc.s);
      return;
    }
    // In a junction the ways of all turns lie side by side: a new route goes on from the one already begun.
    const begun = f.inJunction && this.off < 3;
    if (begun) {
      this.loc.lane = f.lanes[f.index];
      this.loc.s = f.s;
    }
    if (
      (!begun && !router.locate(x, z, 14, this.loc, hx, hz)) ||
      !router.locate(gx, gz, 60, this.goalLoc, 0, 0, false) ||
      !router.route(this.loc.lane, this.goalLoc.lane, this.route)
    ) {
      f.clear();
      return;
    }
    f.set(this.route, this.loc.s);
  }

  /** Pure pursuit from the rear axle toward (ax, az). */
  private steerAt(ax: number, az: number, px: number, pz: number, speed: number): void {
    const v = this.vehicle;
    const c = v.controls;
    const half = v.def.wheelbase / 2;
    const rx = px - fwd.x * half;
    const rz = pz - fwd.z * half;
    const dx = ax - rx;
    const dz = az - rz;
    const ahead = dx * fwd.x + dz * fwd.z;
    const left = dx * fwd.z - dz * fwd.x;
    let delta: number;
    if (ahead < 0.5) {
      // Behind us: full lock toward it.
      delta = left >= 0 ? 1 : -1;
      delta *= 0.6;
    } else {
      const d2 = Math.max(1, ahead * ahead + left * left);
      delta = Math.atan((v.def.wheelbase * 2 * left) / d2);
    }
    const limit = steeringLimit(v.def.steering, Math.abs(speed), v.roadGrip);
    c.steer = clamp(-delta / Math.max(1e-3, limit), -1, 1);
    this.lastSteer = c.steer;
  }

  /** Throttle / brake toward a desired forward speed. */
  private hold(c: RaycastVehicle['controls'], speed: number, desired: number): void {
    if (desired < 0.5 && Math.abs(speed) < 0.6) {
      c.throttle = 0;
      c.brake = 1;
      return;
    }
    const err = desired - speed;
    if (err > 0) {
      const heavy = this.vehicle.def.mass > 3000;
      c.throttle = clamp(err * (heavy ? 0.5 : 0.32) + 0.06 + 0.0006 * speed * speed, 0, 1);
      c.brake = 0;
    } else {
      c.throttle = 0;
      c.brake = err < -0.8 ? clamp(-err * 0.22, 0.05, 1) : 0;
    }
  }
}
