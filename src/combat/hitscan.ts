import type { RigidBody } from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { Group, interactionGroups, membershipOf } from '../physics/collision-groups';
import { createRayHit, type PhysicsWorld } from '../physics/physics-world';
import { RaycastVehicle } from '../vehicles/sim/raycast-vehicle';
import { toVehicle } from '../vehicles/vehicle-frame';
import type { VehicleInstance, VehicleManager } from '../vehicles/vehicle-manager';
import type { WaterQuery } from '../vehicles/sim/vehicle-sim';
import { hitboxZone, type HitboxHit } from './hitboxes/hitbox-set';
import { rayCapsule, raySphere, rayWheel } from './hitboxes/ray-shapes';
import type { CombatTarget, TargetRegistry } from './targets';
import type { HitZone } from './weapons/weapon-def';

/** What bullets collide with in the physics world (characters are tested on their hitboxes). */
export const SHOT_GROUPS = interactionGroups(
  0xffff,
  Group.WORLD | Group.PROP | Group.VEHICLE | Group.DEBRIS | Group.SEABED,
);

export const HITSCAN = {
  /** Characters farther than this from the shooter are tested on one capsule, not per bone. */
  boneRange: 100,
  coarseRadius: 0.28,
  /** Above this fraction of a vehicle's height a shot is in the window band and can reach occupants. */
  glassBand: 0.55,
  /** A wheel this far behind the place where a shot meets the same vehicle's body is still hit (m): it sits in its arch. */
  arch: 0.3,
} as const;

export type ShotHitKind = 'none' | 'world' | 'prop' | 'vehicle' | 'character' | 'water';

export interface ShotHit {
  kind: ShotHitKind;
  distance: number;
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  target: CombatTarget | null;
  zone: HitZone;
  hitbox: number;
  vehicle: VehicleInstance | null;
  /** The wheel of that vehicle that is hit (−1: its body). */
  wheel: number;
  /** The shot went through this vehicle's window to reach its occupant. */
  throughGlass: VehicleInstance | null;
}

export function emptyShotHit(): ShotHit {
  return {
    kind: 'none',
    distance: 0,
    x: 0,
    y: 0,
    z: 0,
    nx: 0,
    ny: 1,
    nz: 0,
    target: null,
    zone: 'torso',
    hitbox: -1,
    vehicle: null,
    wheel: -1,
    throughGlass: null,
  };
}

const local = new THREE.Vector3();
const from = new THREE.Vector3();
const way = new THREE.Vector3();

/**
 * Hitscan: one Rapier ray against the static world, street furniture, vehicles and debris, plus
 * analytic tests against every character's per-bone hitboxes (one coarse capsule beyond 100 m),
 * the water surface, and vehicle occupants through the window glass. The nearest hit wins.
 */
export class Hitscan {
  private readonly ray = createRayHit();
  private readonly boneHit: HitboxHit = { distance: 0, zone: 'torso', index: -1 };

  constructor(
    private readonly physics: PhysicsWorld,
    private readonly targets: TargetRegistry,
    private readonly vehicles: VehicleManager | null,
    private readonly water: WaterQuery | null,
  ) {}

  /**
   * Casts a unit-direction ray up to `range`. `shooter` (may be null) is never hit and its body is
   * excluded. Writes the nearest hit into `out` and returns its kind.
   */
  cast(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    range: number,
    shooter: CombatTarget | null,
    out: ShotHit,
  ): ShotHitKind {
    out.kind = 'none';
    out.target = null;
    out.vehicle = null;
    out.throughGlass = null;
    out.wheel = -1;
    out.hitbox = -1;
    out.zone = 'torso';
    out.distance = range;
    const exclude: RigidBody | undefined = shooter?.body ?? undefined;
    let best = range;
    // 1) Physics world.
    const ray = this.ray;
    let worldVehicle: VehicleInstance | null = null;
    if (this.physics.castRay(ox, oy, oz, dx, dy, dz, range, ray, SHOT_GROUPS, exclude)) {
      best = ray.distance;
      out.kind = 'world';
      out.nx = ray.nx;
      out.ny = ray.ny;
      out.nz = ray.nz;
      const collider = ray.collider;
      if (collider) {
        const v = this.vehicles?.byCollider(collider.handle);
        if (v) {
          out.kind = 'vehicle';
          out.vehicle = v;
          worldVehicle = v;
        } else if ((membershipOf(collider.collisionGroups()) & Group.PROP) !== 0) out.kind = 'prop';
      }
    }
    // 2) Water surface (shots into the harbour).
    const water = this.water;
    if (water && dy < -1e-4 && oy > water.waterLevel) {
      const t = (water.waterLevel - oy) / dy;
      if (t >= 0 && t < best && water.isWater(ox + dx * t, oz + dz * t)) {
        best = t;
        out.kind = 'water';
        out.vehicle = null;
        worldVehicle = null;
        out.nx = 0;
        out.ny = 1;
        out.nz = 0;
      }
    }
    // 3) Wheels: they are no colliders, and stand in the arches or below the body.
    if (this.wheelAhead(ox, oy, oz, dx, dy, dz, best, out)) {
      best = out.distance;
      worldVehicle = out.vehicle;
    }
    // Window band of the vehicle hit: occupants of that vehicle can be reached behind it.
    let glassLimit = -1;
    if (worldVehicle && out.kind === 'vehicle' && out.wheel < 0) {
      toVehicle(worldVehicle, local.set(ox + dx * best, oy + dy * best, oz + dz * best));
      if (local.y > worldVehicle.def.height * HITSCAN.glassBand)
        glassLimit = best + worldVehicle.def.width * 1.3;
    }
    // 4) Characters.
    const list = this.targets.list;
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      if (t === shooter || !t.hittable) continue;
      let limit = best;
      if (t.vehicleId >= 0) {
        if (!worldVehicle || worldVehicle.id !== t.vehicleId || glassLimit < 0) continue;
        // Behind the glass — unless someone in front of the vehicle was already hit.
        limit = (out.kind as ShotHitKind) === 'character' ? best : glassLimit;
      }
      const root = t.feet;
      const s = t.height / 1.8;
      // Someone who is going down may still be upright, or lie flat.
      const cy = root.y + (t.down ? 0.5 : 0.8) * s;
      const tb = raySphere(ox, oy, oz, dx, dy, dz, root.x, cy, root.z, (t.down ? 1.5 : 1.25) * s);
      if (tb < 0 || tb >= limit) continue;
      const fx = root.x - ox;
      const fz = root.z - oz;
      if (fx * fx + fz * fz > HITSCAN.boneRange * HITSCAN.boneRange && !t.down) {
        const tc = rayCapsule(
          ox,
          oy,
          oz,
          dx,
          dy,
          dz,
          root.x,
          root.y + HITSCAN.coarseRadius,
          root.z,
          root.x,
          root.y + t.height - HITSCAN.coarseRadius,
          root.z,
          HITSCAN.coarseRadius,
        );
        if (tc < 0 || tc >= limit) continue;
        const hy = oy + dy * tc - root.y;
        this.setCharacter(
          out,
          t,
          tc,
          hy > t.height * 0.86 ? 'head' : hy < t.height * 0.5 ? 'leg' : 'torso',
          -1,
        );
        best = tc;
        out.throughGlass = t.vehicleId >= 0 ? worldVehicle : null;
        continue;
      }
      t.hitboxes.update();
      if (!t.hitboxes.raycast(ox, oy, oz, dx, dy, dz, limit, this.boneHit)) continue;
      best = this.boneHit.distance;
      this.setCharacter(out, t, best, hitboxZone(this.boneHit.index), this.boneHit.index);
      out.throughGlass = t.vehicleId >= 0 ? worldVehicle : null;
    }
    out.distance = best;
    out.x = ox + dx * best;
    out.y = oy + dy * best;
    out.z = oz + dz * best;
    if ((out.kind as ShotHitKind) === 'character') {
      out.nx = -dx;
      out.ny = -dy;
      out.nz = -dz;
      if (!out.throughGlass) out.vehicle = null;
    }
    return out.kind;
  }

  private setCharacter(out: ShotHit, t: CombatTarget, distance: number, zone: HitZone, hitbox: number): void {
    out.kind = 'character';
    out.target = t;
    out.distance = distance;
    out.zone = zone;
    out.hitbox = hitbox;
    out.wheel = -1;
  }

  /** The first wheel nearer than `limit` on the way of a shot; writes it into `out`. */
  private wheelAhead(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    limit: number,
    out: ShotHit,
  ): boolean {
    if (!this.vehicles) return false;
    const body = out.vehicle;
    let found = false;
    for (const v of this.vehicles.vehicles) {
      if (!(v.sim instanceof RaycastVehicle)) continue;
      const p = v.sim.body.translation();
      const near = raySphere(ox, oy, oz, dx, dy, dz, p.x, p.y + 0.5, p.z, v.def.wheelbase / 2 + 1.2);
      if (near < 0 || near > limit) continue;
      const reach = v === body ? limit + HITSCAN.arch : limit;
      toVehicle(v, from.set(ox, oy, oz));
      toVehicle(v, way.set(ox + dx, oy + dy, oz + dz)).sub(from);
      const { wheels } = v.sim;
      for (let i = 0; i < wheels.length; i++) {
        const w = wheels[i];
        if (w.detached) continue;
        const t = rayWheel(
          from.x - w.hx,
          from.y - (w.hy - w.suspensionLength),
          from.z - w.hz,
          way.x,
          way.y,
          way.z,
          v.def.wheelRadius,
          v.def.wheelWidth / 2,
        );
        if (t < 0 || t > reach || (found && t >= out.distance)) continue;
        found = true;
        out.kind = 'vehicle';
        out.vehicle = v;
        out.wheel = i;
        out.distance = t;
        out.nx = -dx;
        out.ny = -dy;
        out.nz = -dz;
      }
    }
    return found;
  }

  /** True if the segment between two points is free of world geometry and vehicles. */
  clear(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    exclude?: RigidBody,
  ): boolean {
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-4) return true;
    return !this.physics.castRay(ax, ay, az, dx, dy, dz, len, this.ray, SHOT_GROUPS, exclude);
  }
}
