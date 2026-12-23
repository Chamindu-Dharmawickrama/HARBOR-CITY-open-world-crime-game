import * as THREE from 'three';
import { headingOf, standingOn, supportOf } from '../../core/attitude';
import { EventBus, type GameEvents } from '../../core/events';
import { World } from '../../ecs/world';
import { Group, interactionGroups } from '../../physics/collision-groups';
import { PhysicsWorld } from '../../physics/physics-world';
import type { Rapier } from '../../physics/rapier';
import { createVehicleMaterials } from '../body/vehicle-materials';
import type { WaterQuery } from '../sim/vehicle-sim';
import type { VehicleDef } from '../vehicle-def';
import { VehicleManager, type VehicleInstance } from '../vehicle-manager';
import { ExitSpots } from './exit-spots';
import { vehicleBox } from './vehicle-box';
import { VehicleRecovery } from './vehicle-recovery';

/** Test helper: a flat yard with real vehicles, the recovery service and the exit finder. */
export const TICK = 1 / 60;

/** Ways to lie: rotation axis in the vehicle's frame (x, z) and angle. */
export const LIES = {
  roof: [0, 1, Math.PI],
  left: [0, 1, Math.PI / 2],
  right: [0, 1, -Math.PI / 2],
  nose: [1, 0, Math.PI / 2],
  tail: [1, 0, -Math.PI / 2],
} as const;
export type Lie = keyof typeof LIES;

export interface RecoveryYard {
  readonly physics: PhysicsWorld;
  readonly manager: VehicleManager;
  readonly recovery: VehicleRecovery;
  readonly exits: ExitSpots;
  readonly bus: EventBus<GameEvents>;
  /** Vehicles set right so far: their ids (one with a minus was moved to the road). */
  readonly righted: number[];
  /** Spawns a vehicle and lays it down with its middle over (x, z). */
  lay(def: VehicleDef, lie: Lie, x?: number, z?: number, yaw?: number, ground?: number): VehicleInstance;
  step(seconds: number, each?: () => void): void;
}

export function lieDown(
  v: VehicleInstance,
  lie: Lie,
  x: number,
  z: number,
  yaw: number,
  ground: number,
): void {
  const [ax, az, angle] = LIES[lie];
  const q = new THREE.Quaternion();
  standingOn(yaw, 0, 1, 0, q);
  q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(ax, 0, az), angle));
  const box = vehicleBox(v.def);
  const middle = new THREE.Vector3(0, box.cy, box.cz).applyQuaternion(q);
  v.sim.body.setRotation(q, true);
  v.sim.body.setTranslation(
    {
      x: x - middle.x,
      y: ground + supportOf(q, box.hx, box.hy, box.hz) + 0.05 - middle.y,
      z: z - middle.z,
    },
    true,
  );
  v.sim.settle();
  v.spawnGrace = 1;
}

export function recoveryYard(
  rapier: Rapier,
  water: WaterQuery = { waterLevel: -20, isWater: () => false },
  ground = true,
): RecoveryYard {
  const physics = new PhysicsWorld(rapier);
  if (ground) physics.createFixedBox({ halfExtents: [300, 1, 300], position: [0, -1, 0] });
  physics.world.step();
  const manager = new VehicleManager(
    physics,
    new World(4096),
    new THREE.Scene(),
    createVehicleMaterials(),
    water,
  );
  const bus = new EventBus<GameEvents>();
  const recovery = new VehicleRecovery(physics, manager, water, bus);
  const exits = new ExitSpots(physics, water);
  const righted: number[] = [];
  bus.on('vehicle:righted', (e) => righted.push(e.moved ? -e.vehicle : e.vehicle));
  const systems = [recovery.createFixedSystem(), manager.createFixedSystem()];
  let tick = 0;
  return {
    physics,
    manager,
    recovery,
    exits,
    bus,
    righted,
    lay: (def, lie, x = 0, z = 0, yaw = 0, at = 0) => {
      const v = manager.spawn(def, x, at + 0.1, z, yaw, { engineOn: true });
      lieDown(v, lie, x, z, yaw, at);
      return v;
    },
    step: (seconds, each) => {
      for (let i = 0; i < Math.round(seconds / TICK); i++) {
        tick++;
        const ctx = { dt: TICK, tick, time: tick * TICK };
        for (const s of systems) s.fixedUpdate(ctx);
        physics.step();
        bus.flush();
        each?.();
      }
    },
  };
}

const ALL = interactionGroups(0xffff, Group.WORLD | Group.VEHICLE | Group.PROP);

/** Could someone stand at this spot: nothing solid in the way of a body, ground (or water) at the feet? */
export function standable(yard: RecoveryYard, p: { x: number; y: number; z: number }): boolean {
  const { physics } = yard;
  return ![0.45, 0.95, 1.45].some((h) => physics.overlapsSphere(p.x, p.y + h, p.z, 0.3, ALL));
}

/** Heading of a vehicle, however it lies. */
export function heading(v: VehicleInstance): number {
  return headingOf(v.sim.body.rotation());
}
