import * as THREE from 'three';
import { attitudeOf, headingOf, standingOn } from '../../core/attitude';
import type { EventBus, GameEvents } from '../../core/events';
import type { FixedSystem } from '../../ecs/scheduler';
import { Group, interactionGroups } from '../../physics/collision-groups';
import { createRayHit, type PhysicsWorld } from '../../physics/physics-world';
import { RaycastVehicle } from '../sim/raycast-vehicle';
import type { Onlooker } from '../../world/onlooker';
import type { WaterQuery } from '../sim/vehicle-sim';
import type { VehicleInstance, VehicleManager } from '../vehicle-manager';
import { Righting, type VehiclePose } from './righting';
import { vehicleBox } from './vehicle-box';

export const RECOVERY = {
  /** Lying still: slower than this (m/s, rad/s). Above `tumble` it is still rolling: start again. */
  restSpeed: 0.6,
  restSpin: 0.7,
  tumble: 2.5,
  /** Its driver can put it back this long after it came to rest (s) … */
  readyAfter: 0.4,
  /** Other drivers climb out this long after it came to rest off its wheels (s). */
  climbOutAfter: 0.8,
  /** … and it rolls back by itself after this long if the player at the wheel does nothing. */
  autoAfter: 8,
  /** On its wheels but going nowhere: this long on the pedals (s) without getting this far (m). */
  stuckAfter: 3.5,
  stuckWithin: 1.6,
  /** AI drivers back out and try again by themselves; after this long (s) within this distance (m) it is no use. */
  jammedAfter: 14,
  jammedWithin: 7,
  /** Share of the hull under water above which a car cannot be helped (it is sinking). */
  wet: 0.15,
  /** Steepest ground to stand on (rise over run) and how uneven it may be under the wheels (m). */
  slope: 0.42,
  uneven: 0.4,
  /** A box this far off the ground must be free (kerbs, small debris do not count) (m). */
  under: 0.34,
  /** Offsets tried around the vehicle before moving it to the road (m). */
  offsets: [0.8, 1.6, 2.4],
  /** The road spot keeps this much room ahead and behind (m); search radii, one after another (m). */
  roadRoom: 1.5,
  roadRadii: [90, 260],
  /** Boats: distances of open water tried (m). */
  water: [0, 2, 4, 7, 11, 16, 24, 34, 46, 60],
  /** Set down this far above the ground (m): the springs take it. */
  drop: 0.05,
  /** Contacts do no damage for this long after it is set down (s). */
  grace: 1.5,
} as const;

/** Clear stretches of road to put a stranded vehicle on (the lane network, supplied by the game). */
export interface RoadSpots {
  /**
   * Visits road spots around (x, y, z) from the nearest outwards until `accept` takes one: position on
   * the lane and its direction. True if one was taken.
   */
  nearest(
    x: number,
    y: number,
    z: number,
    radius: number,
    accept: (x: number, y: number, z: number, yaw: number) => boolean,
  ): boolean;
}

export interface RightOptions {
  /** Whoever pushes it over (a car on its roof rolls away from them). */
  readonly pusher?: { readonly x: number; readonly z: number } | null;
  /** Where there is no room to stand: move it to the nearest clear road (default true). */
  readonly far?: boolean;
  /** Only if the player sees neither the vehicle nor the place where it is put. */
  readonly unseen?: boolean;
}

const GROUND = interactionGroups(0xffff, Group.WORLD);
const SOLID = interactionGroups(0xffff, Group.WORLD | Group.VEHICLE | Group.PROP);
const KEEP_CLEAR = interactionGroups(0xffff, Group.WORLD | Group.VEHICLE | Group.PROP | Group.CHARACTER);

const position = new THREE.Vector3();
const rotation = new THREE.Quaternion();
const lin = { x: 0, y: 0, z: 0 };
const ang = { x: 0, y: 0, z: 0 };

function speedOf(v: { x: number; y: number; z: number }): number {
  return Math.hypot(v.x, v.y, v.z);
}

/** Can this vehicle be put back on its wheels at all? Not a burning, burnt-out or sinking one. */
export function rightable(v: VehicleInstance): boolean {
  if (v.righting || v.wrecked || v.onFire) return false;
  const w = v.sim.water;
  return v.def.kind === 'boat' || (!w.drowned && w.submerged < RECOVERY.wet);
}

/** What the player at the wheel needs help with: it lies overturned, or cannot move (null: nothing). */
export function troubleOf(v: VehicleInstance): 'over' | 'stuck' | null {
  if (!rightable(v)) return null;
  if (v.overturned >= RECOVERY.readyAfter) return 'over';
  return v.stuck >= RECOVERY.stuckAfter && canDrive(v) ? 'stuck' : null;
}

/** An AI driver has tried in vain for long enough to get on: only help from outside gets it out of there. */
export function isJammed(v: VehicleInstance): boolean {
  return v.driver === 'npc' && v.stuck >= RECOVERY.jammedAfter && rightable(v);
}

/** Is there a wheel left that the engine turns? Without one another place on the road is no help. */
function canDrive({ sim }: VehicleInstance): boolean {
  return !(sim instanceof RaycastVehicle) || sim.wheels.some((w) => w.driven && !w.detached);
}

/**
 * Overturned and stranded vehicles. Every step it notes how each vehicle lies (`attitude`), how long it
 * has lain still off its wheels (`overturned`) and how long its driver has tried in vain to drive off
 * (`stuck`). `right()` puts one back on its wheels: rolled over where it lies if there is room, else
 * moved to the nearest clear road. It repairs nothing.
 */
export class VehicleRecovery {
  /** Clear road to fall back on (null: none, e.g. the test course). */
  roads: RoadSpots | null = null;
  /** What the player sees (null: nothing). */
  onlooker: Onlooker | null = null;
  /** Vehicles put back so far (tests, probes): rolled over in place, moved to the road. */
  readonly counters = { rolled: 0, moved: 0 };
  private readonly hit = createRayHit();
  private readonly heights = [0, 0, 0, 0, 0];

  constructor(
    private readonly physics: PhysicsWorld,
    private readonly vehicles: VehicleManager,
    private readonly water: WaterQuery,
    private readonly bus: EventBus<GameEvents>,
  ) {}

  createFixedSystem(): FixedSystem {
    return {
      name: 'vehicleRecovery',
      phase: 'prePhysics',
      fixedUpdate: (ctx): void => {
        for (const v of this.vehicles.vehicles) {
          if (v.righting) this.step(v, v.righting, ctx.dt);
          else this.watch(v, ctx.dt);
        }
      },
    };
  }

  /**
   * Starts putting a vehicle back on its wheels. Returns how: 'roll' (where it lies), 'move' (to the
   * nearest clear road) or null (it cannot be helped, or there is no room and `far` is off).
   */
  right(v: VehicleInstance, options: RightOptions = {}): 'roll' | 'move' | null {
    if (!rightable(v)) return null;
    const far = options.far ?? true;
    const over = v.attitude !== 'wheels';
    const to = this.pose();
    const unseen = options.unseen ?? false;
    if (unseen) {
      const t = v.sim.body.translation();
      if (this.isSeen(v, t.x, t.y, t.z)) return null;
    }
    // One that is stuck on its wheels gains nothing where it stands.
    const near = over && (v.def.kind === 'boat' ? this.afloat(v, to, 1) : this.nearby(v, to));
    let kind: 'roll' | 'move' = 'roll';
    if (!near) {
      if (!far) return null;
      kind = 'move';
      if (!this.elsewhere(v, to, unseen)) {
        if (unseen) return null;
        // Nowhere at all (no road near, everything taken): onto its wheels right here.
        kind = 'roll';
        this.here(v, to);
      }
    }
    v.righting = new Righting(kind, vehicleBox(v.def), this.poseOf(v), to, options.pusher ?? null);
    v.overturned = 0;
    v.stuck = 0;
    if (kind === 'roll') v.sim.setKinematic(true);
    this.counters[kind === 'roll' ? 'rolled' : 'moved']++;
    return kind;
  }

  /**
   * Helps an AI driver who is jammed: puts the car on the nearest clear road, if the player sees neither the car nor
   * that place, and after `inSight` seconds of trying even if they do. Looks for a place once a second.
   */
  helpOut(v: VehicleInstance, inSight = Infinity): boolean {
    const { heldAt } = v;
    if (!isJammed(v) || v.stuck < heldAt.asked + 1) return false;
    heldAt.asked = v.stuck;
    return this.right(v, { unseen: v.stuck < inSight }) !== null;
  }

  /** Forgets about it (the vehicle is put somewhere else by hand). */
  cancel(v: VehicleInstance): void {
    if (!v.righting) return;
    v.righting = null;
    v.sim.setKinematic(false);
  }

  // ---- every step ----------------------------------------------------------------------------------

  private watch(v: VehicleInstance, dt: number): void {
    const sim = v.sim;
    if (sim.kinematic) {
      // Far traffic follows its lane; a frozen mission car keeps what was noted.
      if (v.owner === 'traffic') v.attitude = 'wheels';
      return;
    }
    const body = sim.body;
    v.attitude = attitudeOf(body.rotation());
    if (v.attitude === 'wheels') v.overturned = 0;
    else {
      const speed = body.isSleeping() ? 0 : speedOf(body.linvel(lin));
      const spin = body.isSleeping() ? 0 : speedOf(body.angvel(ang));
      if (speed > RECOVERY.tumble) v.overturned = 0;
      else if (speed < RECOVERY.restSpeed && spin < RECOVERY.restSpin) v.overturned += dt;
    }
    v.stuck = this.struggle(v, dt);
  }

  /** Seconds the driver has meant to drive on without getting anywhere (also to and fro in a gap). */
  private struggle(v: VehicleInstance, dt: number): number {
    const ai = v.driver === 'npc' && v.aiDriven;
    if (v.driver !== 'player' && !ai) return 0;
    const from = v.heldAt;
    const t = v.sim.body.translation();
    const within = ai ? RECOVERY.jammedWithin : RECOVERY.stuckWithin;
    if (Math.hypot(t.x - from.x, t.z - from.z) > within || v.attitude !== 'wheels') {
      from.x = t.x;
      from.z = t.z;
      from.asked = 0;
      return 0;
    }
    const c = v.sim.controls;
    if (ai) return c.wantsOn ? v.stuck + dt : v.stuck;
    // One pedal, not both (a burnout), and the handbrake off. The brake alone holds a car for a moment
    // before it reverses: `stuckAfter` is far longer.
    const trying = c.throttle > 0.6 !== c.brake > 0.6 && !c.handbrake && v.sim.engineOn;
    return trying ? v.stuck + dt : v.stuck;
  }

  private step(v: VehicleInstance, r: Righting, dt: number): void {
    // It caught fire or was blown up on the way: leave it to that.
    if (v.wrecked) {
      if (r.kind === 'roll') v.sim.setKinematic(false);
      v.righting = null;
      return;
    }
    const was = r.time;
    r.time = Math.min(r.length, r.time + dt);
    if (r.kind === 'move') {
      if (r.dark && !r.placed) {
        r.placed = true;
        // Someone may have driven onto the spot since: look again, now that it is dark.
        if (this.taken(v, r.to)) this.elsewhere(v, r.to);
        this.setDown(v, r.to);
      }
      if (r.done) this.finish(v, true);
      return;
    }
    r.pose(position, rotation);
    const body = v.sim.body;
    body.setNextKinematicTranslation(position);
    body.setNextKinematicRotation(rotation);
    if (was >= r.length) {
      this.setDown(v, r.to);
      this.finish(v, false);
    }
  }

  /** On its wheels at `pose`, standing still. */
  private setDown(v: VehicleInstance, pose: VehiclePose): void {
    v.sim.setKinematic(false);
    const body = v.sim.body;
    body.setTranslation(pose.position, true);
    body.setRotation(pose.rotation, true);
    v.sim.settle();
    v.attitude = 'wheels';
    v.spawnGrace = RECOVERY.grace;
    if (v.driver !== 'none') v.sim.engineOn = !v.wrecked && !v.sim.water.drowned;
    if (v.sim instanceof RaycastVehicle) v.sim.balanced = true;
  }

  private finish(v: VehicleInstance, moved: boolean): void {
    v.righting = null;
    const t = v.sim.body.translation();
    this.bus.emit('vehicle:righted', { vehicle: v.id, x: t.x, y: t.y, z: t.z, moved });
  }

  // ---- where to put it -----------------------------------------------------------------------------

  private pose(): VehiclePose {
    return { position: new THREE.Vector3(), rotation: new THREE.Quaternion() };
  }

  private poseOf(v: VehicleInstance): VehiclePose {
    const t = v.sim.body.translation();
    const q = v.sim.body.rotation();
    return {
      position: new THREE.Vector3(t.x, t.y, t.z),
      rotation: new THREE.Quaternion(q.x, q.y, q.z, q.w),
    };
  }

  /** Middle of the vehicle's box in the world. */
  private middle(v: VehicleInstance, out: THREE.Vector3): THREE.Vector3 {
    const box = vehicleBox(v.def);
    const pose = this.poseOf(v);
    return out.set(0, box.cy, box.cz).applyQuaternion(pose.rotation).add(pose.position);
  }

  /** Room to stand where it lies, or a step to the side. */
  private nearby(v: VehicleInstance, out: VehiclePose): boolean {
    const c = this.middle(v, new THREE.Vector3());
    const yaw = headingOf(v.sim.body.rotation());
    if (this.stands(v, c.x, c.z, c.y + 0.9, yaw, 0, SOLID, out)) return true;
    for (const r of RECOVERY.offsets) {
      for (let k = 0; k < 8; k++) {
        const a = yaw + (k / 8) * Math.PI * 2;
        const dx = Math.sin(a);
        const dz = Math.cos(a);
        // Not through a wall, a fence or a parked car.
        if (this.physics.castRay(c.x, c.y, c.z, dx, 0, dz, r + 0.5, this.hit, SOLID, v.sim.body)) continue;
        if (this.stands(v, c.x + dx * r, c.z + dz * r, c.y + 0.9, yaw, 0, KEEP_CLEAR, out)) return true;
      }
    }
    return false;
  }

  private isSeen(v: VehicleInstance, x: number, y: number, z: number): boolean {
    return this.onlooker?.sees(x, y, z, v.def.height, v.def.length / 2) ?? false;
  }

  /** The nearest clear road (boats: open water), out of the player's sight if it must be. */
  private elsewhere(v: VehicleInstance, out: VehiclePose, unseen = false): boolean {
    if (v.def.kind === 'boat') return this.afloat(v, out, RECOVERY.water.length);
    const roads = this.roads;
    if (!roads) return false;
    const c = this.middle(v, new THREE.Vector3());
    const accept = (x: number, y: number, z: number, yaw: number): boolean =>
      this.stands(v, x, z, y + 2.5, yaw, RECOVERY.roadRoom, KEEP_CLEAR, out) &&
      !(unseen && this.isSeen(v, x, y, z));
    return RECOVERY.roadRadii.some((r) => roads.nearest(c.x, c.y, c.z, r, accept));
  }

  /** Last resort: upright where it is, whatever is around. */
  private here(v: VehicleInstance, out: VehiclePose): void {
    const c = this.middle(v, new THREE.Vector3());
    const box = vehicleBox(v.def);
    const yaw = headingOf(v.sim.body.rotation());
    const from = c.y + 0.9;
    const ground = this.physics.castRay(c.x, from, c.z, 0, -1, 0, 6, this.hit, GROUND)
      ? this.hit.y
      : c.y - box.hy;
    standingOn(yaw, 0, 1, 0, out.rotation);
    out.position
      .set(0, 0, -box.cz)
      .applyQuaternion(out.rotation)
      .add(position.set(c.x, ground + 0.15, c.z));
  }

  /** Is something standing on a road spot that was free a moment ago? */
  private taken(v: VehicleInstance, pose: VehiclePose): boolean {
    const box = vehicleBox(v.def);
    return v.def.kind !== 'boat' && !this.free(v, pose, box.hz, KEEP_CLEAR);
  }

  /**
   * Can it stand on its wheels with its middle at (x, z), facing `yaw`? Ground under all four wheels
   * (searched down from `fromY`), not too steep or uneven, dry, and room for the body plus `spare` m
   * at either end.
   */
  private stands(
    v: VehicleInstance,
    x: number,
    z: number,
    fromY: number,
    yaw: number,
    spare: number,
    solid: number,
    out: VehiclePose,
  ): boolean {
    const d = v.def;
    const box = vehicleBox(d);
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    // Origin (between the axles) under the middle; left of the heading is (cos, −sin).
    const ox = x - fx * box.cz;
    const oz = z - fz * box.cz;
    const half = d.wheelbase / 2;
    const side = d.kind === 'bike' ? 0.05 : d.track / 2;
    const h = this.heights;
    for (let i = 0; i < 5; i++) {
      const along = i === 4 ? 0 : i < 2 ? half : -half;
      const across = i === 4 ? 0 : i % 2 === 0 ? side : -side;
      const wx = ox + fx * along + fz * across;
      const wz = oz + fz * along - fx * across;
      const y = this.groundAt(wx, fromY, wz);
      if (y === null) return false;
      h[i] = y;
    }
    const mean = (h[0] + h[1] + h[2] + h[3]) / 4;
    const pitch = (h[0] + h[1] - h[2] - h[3]) / 2 / d.wheelbase;
    const roll = d.kind === 'bike' ? 0 : (h[0] - h[1] + h[2] - h[3]) / 2 / d.track;
    if (Math.abs(pitch) > RECOVERY.slope || Math.abs(roll) > RECOVERY.slope) return false;
    // What is left once the slope is taken out: one wheel over a hole, a hump in the middle.
    const twist = Math.abs(h[0] - h[1] - h[2] + h[3]) / 2;
    if (twist > RECOVERY.uneven || Math.abs(h[4] - mean) > RECOVERY.uneven) return false;
    // Normal of that slope.
    let nx = -(fx * pitch + fz * roll);
    let ny = 1;
    let nz = -(fz * pitch - fx * roll);
    const len = Math.hypot(nx, ny, nz);
    nx /= len;
    ny /= len;
    nz /= len;
    standingOn(yaw, nx, ny, nz, out.rotation);
    out.position.set(ox, mean + RECOVERY.drop, oz);
    return this.free(v, out, box.hz + spare, solid);
  }

  /** Nothing solid in the vehicle's box at `pose` (kerbs and small debris under it do not count). */
  private free(v: VehicleInstance, pose: VehiclePose, hz: number, solid: number): boolean {
    const box = vehicleBox(v.def);
    const under = Math.min(RECOVERY.under, box.hy);
    const hy = box.hy - under / 2;
    position
      .set(0, box.cy + under / 2, box.cz)
      .applyQuaternion(pose.rotation)
      .add(pose.position);
    return !this.physics.overlapsBox(
      position.x,
      position.y,
      position.z,
      pose.rotation,
      box.hx,
      hy,
      hz,
      solid,
      v.sim.body,
    );
  }

  private groundAt(x: number, fromY: number, z: number): number | null {
    if (!this.physics.castRay(x, fromY, z, 0, -1, 0, 6, this.hit, GROUND)) return null;
    if (this.hit.ny < 0.6) return null;
    // Shallows: it would only stand in the sea.
    if (this.water.isWater(x, z) && this.hit.y < this.water.waterLevel + 0.1) return null;
    return this.hit.y;
  }

  /** Boats: right side up on open water, the nearest of the first `rings` distances with room. */
  private afloat(v: VehicleInstance, out: VehiclePose, rings: number): boolean {
    const box = vehicleBox(v.def);
    const t = v.sim.body.translation();
    const yaw = headingOf(v.sim.body.rotation());
    const level = this.water.waterLevel;
    standingOn(yaw, 0, 1, 0, out.rotation);
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const wet = (x: number, z: number): boolean => {
      for (const a of [-1, 1])
        for (const b of [-1, 1])
          if (
            !this.water.isWater(x + fx * box.hz * a + fz * box.hx * b, z + fz * box.hz * a - fx * box.hx * b)
          )
            return false;
      return this.water.isWater(x, z);
    };
    for (let i = 0; i < rings; i++) {
      const r = RECOVERY.water[i];
      const steps = r === 0 ? 1 : 12;
      for (let k = 0; k < steps; k++) {
        const a = yaw + (k / steps) * Math.PI * 2;
        const x = t.x + Math.sin(a) * r;
        const z = t.z + Math.cos(a) * r;
        if (!wet(x, z)) continue;
        out.position.set(x, level - (v.def.boat?.draft ?? 0), z);
        const solid = i === 0 ? SOLID : KEEP_CLEAR;
        if (this.free(v, out, box.hz, solid)) return true;
      }
    }
    return false;
  }
}
