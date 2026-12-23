import type { Rotation, Vector } from '@dimforge/rapier3d-compat';
import type { VehicleManager } from '../vehicles/vehicle-manager';
import { createWayOut, wayOutOf } from '../vehicles/way-out';
import type { CombatTarget, TargetRegistry } from './targets';

export const PEOPLE_AND_VEHICLES = {
  /** Room a body needs beside a vehicle (m); less than its capsule, whose own sweep keeps it farther away. */
  radius: 0.28,
  /** Someone pushed along by the nose or the tail slips off sideways at this share of its speed. */
  slip: 0.6,
} as const;

const at: Vector = { x: 0, y: 0, z: 0 };
const turn: Rotation = { x: 0, y: 0, z: 0, w: 1 };
const velocity: Vector = { x: 0, y: 0, z: 0 };
const way = createWayOut();

/**
 * Vehicles and people on foot do not meet in the physics step (`CAPSULE_GROUPS` of the character motor).
 * A vehicle that moves into somebody pushes them out of its way here, and nobody can push a vehicle.
 */
export class PeopleAndVehicles {
  constructor(
    private readonly vehicles: VehicleManager,
    private readonly targets: TargetRegistry,
    /** Who is moved here (people of the crowd get out of the way by themselves). */
    private readonly applies: (t: CombatTarget) => boolean,
  ) {}

  /** After the physics step. */
  fixedUpdate(dt: number): void {
    const { list } = this.targets;
    for (const v of this.vehicles.vehicles) {
      const { def, sim } = v;
      if (def.kind === 'boat' || v.righting) continue;
      sim.body.translation(at);
      const reach = def.length + 1;
      let posed = false;
      for (const t of list) {
        const { feet } = t;
        if (Math.abs(feet.x - at.x) > reach || Math.abs(feet.z - at.z) > reach) continue;
        if (!t.alive || t.down || t.vehicleId >= 0 || !t.hittable || !this.applies(t)) continue;
        if (!posed) {
          sim.body.rotation(turn);
          sim.body.linvel(velocity);
          posed = true;
        }
        const { radius, slip } = PEOPLE_AND_VEHICLES;
        if (!wayOutOf(def, at, turn, feet.x, feet.y, feet.z, t.height, radius, way)) continue;
        // To the side of the vehicle they are on.
        const lx = 1 - 2 * (turn.y * turn.y + turn.z * turn.z);
        const lz = 2 * (turn.x * turn.z - turn.w * turn.y);
        const side = (feet.x - at.x) * lx + (feet.z - at.z) * lz >= 0 ? 1 : -1;
        const pushed = Math.max(0, velocity.x * way.nx + velocity.z * way.nz) * slip * dt * side;
        const across = 1 - Math.abs(way.nx * lx + way.nz * lz);
        t.shove(way.nx * way.depth + lx * pushed * across, way.nz * way.depth + lz * pushed * across);
      }
    }
  }
}
