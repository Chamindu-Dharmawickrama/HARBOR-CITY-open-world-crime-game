import * as THREE from 'three';
import { headingOf, reachOf, supportOf, upOf, type QuatLike } from '../../core/attitude';
import { Group, interactionGroups } from '../../physics/collision-groups';
import { createRayHit, type PhysicsWorld } from '../../physics/physics-world';
import type { VehicleSim, WaterQuery } from '../sim/vehicle-sim';
import { vehicleBox } from './vehicle-box';

/** Where someone stands after climbing out: feet on the ground, facing away from the vehicle. */
export interface ExitSpot {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export function createExitSpot(): ExitSpot {
  return { x: 0, y: 0, z: 0, yaw: 0 };
}

/** The vehicle being left: its physics and where its doors open (local stand points). */
export interface ExitVehicle {
  readonly sim: Pick<VehicleSim, 'body' | 'def'>;
  readonly view: {
    readonly model: {
      readonly seat: THREE.Vector3;
      readonly doors: readonly {
        readonly stand: THREE.Vector3;
        readonly front: boolean;
        readonly side: number;
      }[];
    };
  };
}

export const EXIT = {
  /** Standing on its wheels at least this upright (cosine), people use the doors. */
  doorsUp: 0.8,
  /** Room a standing body needs: radius, and the two heights checked above its feet (m). */
  radius: 0.32,
  low: 0.5,
  high: 1.4,
  /** Body centre to the hull, nearest ring first (m); directions tried around the vehicle. */
  rings: [0.75, 1.3, 2.2],
  directions: 16,
  /**
   * The ground may lie this far below the vehicle's lowest point (a long one standing on its nose has
   * its middle 6 m up); the search starts this far above its middle (m).
   */
  below: 2.5,
  above: 0.9,
  /** Ground less steep than this (normal y). */
  flat: 0.65,
  /** Feet of someone afloat below the surface (m): they swim at once. */
  afloat: 1.27,
} as const;

const GROUND = interactionGroups(0xffff, Group.WORLD);
const SOLID = interactionGroups(0xffff, Group.WORLD | Group.VEHICLE | Group.PROP);
const TAKEN = interactionGroups(0xffff, Group.WORLD | Group.VEHICLE | Group.PROP | Group.CHARACTER);

/**
 * Finds a safe place to stand beside a vehicle, however it lies. On its wheels that is beside a door;
 * on its side, roof or nose the doors point into the ground or the air, so clear ground around it is
 * searched instead: solid footing, room for a body, and no wall between it and the vehicle.
 */
export class ExitSpots {
  private readonly hit = createRayHit();
  private readonly centre = new THREE.Vector3();
  private readonly point = new THREE.Vector3();
  private readonly seat = new THREE.Vector3();
  private readonly quat = new THREE.Quaternion();
  private readonly order: number[] = [];
  /** How far down from there the ground is looked for (this search). */
  private reach = 0;

  constructor(
    private readonly physics: PhysicsWorld,
    private readonly water: WaterQuery,
  ) {}

  /** Where someone in the seat at `seat` (vehicle frame) gets out: at the door `stand`, else on their side. */
  fromSeat(v: ExitVehicle, seat: THREE.Vector3, stand: THREE.Vector3 | null, out: ExitSpot): ExitSpot {
    const t = v.sim.body.translation();
    const q = v.sim.body.rotation();
    const p = this.seat.copy(seat).applyQuaternion(this.quat.set(q.x, q.y, q.z, q.w));
    return this.find(v, stand, t.x + p.x, t.z + p.z, out);
  }

  /** Where the driver gets out. */
  fromWheel(v: ExitVehicle, out: ExitSpot): ExitSpot {
    const door = v.view.model.doors.find((d) => d.front && d.side > 0);
    return this.fromSeat(v, v.view.model.seat, door?.stand ?? null, out);
  }

  /**
   * Writes the best spot into `out`: at `stand` (a door, in the vehicle's frame) if the vehicle is on
   * its wheels and that is free, else the clear spot nearest to (px, pz). Always finds something: with
   * no room at all people climb onto the vehicle.
   */
  find(v: ExitVehicle, stand: THREE.Vector3 | null, px: number, pz: number, out: ExitSpot): ExitSpot {
    const { body, def } = v.sim;
    const t = body.translation();
    const q = body.rotation();
    const box = vehicleBox(def);
    this.quat.set(q.x, q.y, q.z, q.w);
    this.centre
      .set(0, box.cy, box.cz)
      .applyQuaternion(this.quat)
      .add(this.point.set(t.x, t.y, t.z));
    if (upOf(q) > EXIT.doorsUp) {
      if (stand && this.door(v, stand, out)) return out;
      for (const d of v.view.model.doors) if (this.door(v, d.stand, out)) return out;
      if (this.door(v, this.behind.set(0, 0, box.cz - box.hz - 1.2), out)) return out;
      if (this.door(v, this.behind.set(-(box.hx + 0.85), 0, 0), out)) return out;
    }
    if (this.around(q, box.hx, box.hy, box.hz, px, pz, out)) return out;
    // Walled in: up onto it.
    out.x = this.centre.x;
    out.y = this.centre.y + supportOf(q, box.hx, box.hy, box.hz) + 0.05;
    out.z = this.centre.z;
    out.yaw = headingOf(q);
    return out;
  }

  private readonly behind = new THREE.Vector3();

  /** A stand point of a vehicle on its wheels: free, and not below the ground it stands on. */
  private door(v: ExitVehicle, stand: THREE.Vector3, out: ExitSpot): boolean {
    const body = v.sim.body;
    const t = body.translation();
    const p = this.point.copy(stand).applyQuaternion(this.quat);
    const x = p.x + t.x;
    const z = p.z + t.z;
    let y = p.y + t.y;
    if (this.physics.castRay(x, y + 1, z, 0, -1, 0, 2.5, this.hit, GROUND) && this.hit.ny > EXIT.flat)
      y = Math.max(y, this.hit.y + 0.02);
    if (this.physics.overlapsSphere(x, y + 1, z, 0.38, SOLID, body)) return false;
    this.write(x, y, z, out);
    return true;
  }

  /** Nearest clear ground around a vehicle in any attitude (its own hull counts as solid). */
  private around(
    q: QuatLike,
    hx: number,
    hy: number,
    hz: number,
    px: number,
    pz: number,
    out: ExitSpot,
  ): boolean {
    const c = this.centre;
    const n = EXIT.directions;
    // Directions by how far they turn away from the preferred one: 0, +1, −1, +2, …
    const first = Math.atan2(px - c.x, pz - c.z);
    this.reach = EXIT.above + supportOf(q, hx, hy, hz) + EXIT.below;
    if (this.order.length === 0)
      for (let i = 0; i < n; i++) this.order.push(((i + 1) >> 1) * (i % 2 === 0 ? 1 : -1));
    for (const gap of EXIT.rings) {
      for (const k of this.order) {
        const a = first + (k / n) * Math.PI * 2;
        const dx = Math.sin(a);
        const dz = Math.cos(a);
        const r = reachOf(q, hx, hy, hz, dx, dz) + gap;
        const x = c.x + dx * r;
        const z = c.z + dz * r;
        const y = this.footing(x, z);
        if (y === null || !this.room(x, y, z)) continue;
        // Nothing solid between: never out through a wall.
        const from = Math.max(c.y, y + 0.6);
        if (this.physics.castRay(c.x, from, c.z, dx, 0, dz, r + EXIT.radius, this.hit, GROUND)) continue;
        this.write(x, y, z, out);
        return true;
      }
    }
    return false;
  }

  /** Where feet rest at (x, z): on the ground, or afloat on open water (null: neither). */
  private footing(x: number, z: number): number | null {
    const c = this.centre;
    const level = this.water.waterLevel;
    const wet = this.water.isWater(x, z);
    if (this.physics.castRay(x, c.y + EXIT.above, z, 0, -1, 0, this.reach, this.hit, GROUND)) {
      if (this.hit.ny < EXIT.flat) return null;
      if (!wet || this.hit.y > level - EXIT.afloat) return this.hit.y + 0.03;
    }
    return wet && c.y < level + 1 ? Math.min(level - EXIT.afloat, c.y) : null;
  }

  private room(x: number, y: number, z: number): boolean {
    const p = this.physics;
    return (
      !p.overlapsSphere(x, y + EXIT.low, z, EXIT.radius, TAKEN) &&
      !p.overlapsSphere(x, y + EXIT.high, z, EXIT.radius, TAKEN)
    );
  }

  private write(x: number, y: number, z: number, out: ExitSpot): void {
    out.x = x;
    out.y = y;
    out.z = z;
    out.yaw = Math.atan2(x - this.centre.x, z - this.centre.z);
  }
}
