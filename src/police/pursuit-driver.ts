import { bodyForward } from '../ai/traffic/physics-driver';
import { clamp } from '../core/math';
import { steeringLimit } from '../vehicles/physics/chassis';
import type { RaycastVehicle } from '../vehicles/sim/raycast-vehicle';
import { emptyLocation, type LaneRouter, RouteFollower } from './lane-router';

export const PURSUIT = {
  /** Cornering acceleration planned for on lane routes, on a dry road (m/s²). */
  lateralAccel: 7.5,
  /** Planned braking, on a dry road (m/s²), and how far ahead bends are looked for there (m). */
  brakeDecel: 6.5,
  bendsAhead: 45,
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
  /** Below this speed for this long while meaning to move: back up (s). */
  stuckTime: 1.8,
  reverseTime: 1.3,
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

/** Free distance ahead of the car (m) ignoring the chase target; `max` when clear. */
export type AheadSensor = (
  x: number,
  y: number,
  z: number,
  dx: number,
  dz: number,
  halfWidth: number,
  max: number,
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
  private readonly look = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
  private readonly planned = { x: Infinity, z: Infinity };
  private planTimer = 0;
  /** How far the vehicle is from its route (m). */
  private off = Infinity;
  private stuck = 0;
  private reverse = 0;
  private reverseSteer = 0;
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
    const grip = Math.min(1, v.roadGrip);
    c.handbrake = false;
    this.planTimer -= dt;
    this.pitCool = Math.max(0, this.pitCool - dt);
    if (this.reverse > 0) {
      this.reverse -= dt;
      this.state = 'reverse';
      c.allowReverse = true;
      c.throttle = 0;
      c.brake = 1;
      c.steer = this.reverseSteer;
      if (this.reverse <= 0) this.stuck = 0;
      return;
    }
    c.allowReverse = false;
    if (o.kind === 'stop') {
      this.state = 'stopped';
      this.hold(c, speed, 0);
      c.steer = 0;
      return;
    }
    // Obstacles ahead (sensed ten times a second).
    this.senseTimer -= dt;
    if (this.senseTimer <= 0) {
      this.senseTimer = 0.1;
      const reach = 4 + (speed * speed) / (2 * PURSUIT.brakeDecel * grip) + speed * 0.4;
      const front = v.def.length / 2 - v.def.rearOverhang;
      this.free = this.ahead(
        p.x + fwd.x * front,
        p.y,
        p.z + fwd.z * front,
        fwd.x,
        fwd.z,
        v.def.width / 2,
        reach,
      );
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
        f.lookahead(ld - v.def.wheelbase / 2, this.look);
        aimX = this.look.x;
        aimZ = this.look.z;
        const remaining = f.remaining + (o.kind === 'chase' ? 30 : 0);
        desired = Math.min(
          f.cornerSpeed(
            PURSUIT.bendsAhead / grip,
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
    desired = Math.min(desired, o.maxSpeed);
    // Something in the way (not the target): brake for it.
    if (this.free < Infinity) {
      const room = Math.max(0, this.free - 2.5);
      if (this.state !== 'pit' && !(direct && o.ram))
        desired = Math.min(desired, Math.sqrt(2 * 7 * grip * room));
    }
    this.steerAt(aimX, aimZ, p.x, p.z, speed);
    this.hold(c, speed, desired);
    if (this.state === 'pit') {
      // Commit to the turn-in.
      const min = 0.8;
      if (Math.abs(c.steer) < min) c.steer = (c.steer >= 0 ? 1 : -1) * min;
    }
    // Stuck against something: back up, wheels the other way.
    if (desired > 3 && Math.abs(speed) < 0.8) this.stuck += dt;
    else this.stuck = Math.max(0, this.stuck - dt * 2);
    if (this.stuck > PURSUIT.stuckTime) {
      this.reverse = PURSUIT.reverseTime;
      this.reverseSteer = -Math.sign(this.lastSteer || 1);
      this.stuck = 0;
      this.planTimer = 0;
    }
  }

  /** Backs straight up for a while (s), whatever the orders say. */
  backUp(seconds: number): void {
    this.reverse = Math.max(this.reverse, seconds);
    this.reverseSteer = 0;
  }

  /** Drops the route (new orders elsewhere). */
  reset(): void {
    this.follower?.clear();
    this.planned.x = Infinity;
    this.planTimer = 0;
    this.pitTimer = 0;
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
