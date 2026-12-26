import { beforeAll, describe, expect, it } from 'vitest';
import { createLanePoint } from '../../ai/traffic/lane-network';
import { given } from '../../core/testing/known-bug';
import { Group, interactionGroups } from '../../physics/collision-groups';
import { createRayHit } from '../../physics/physics-world';
import { loadRapier, type Rapier } from '../../physics/rapier';
import { emptyOrders, PursuitDriver } from '../../police/pursuit-driver';
import { lieDown } from '../../vehicles/recovery/recovery-harness';
import type { RaycastVehicle } from '../../vehicles/sim/raycast-vehicle';
import type { VehicleInstance } from '../../vehicles/vehicle-manager';
import { CollisionRig, type Solid, vehicleModel } from './collision-rig';

let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

const SOLID = interactionGroups(0xffff, Group.WORLD | Group.PROP | Group.VEHICLE);

/** A wall across the way of a car that faces +z: its middle, half its width. */
const across = (x: number, z: number, half: number): Solid => ({ at: [x, 1, z], half: [half, 1, 0.3] });

interface Way {
  readonly model?: string;
  readonly solids?: Solid[];
  /** Heading of the car at the start, 0 = straight toward the goal. */
  readonly yaw?: number;
  readonly before?: (rig: CollisionRig, car: VehicleInstance) => void;
}

/** A police or mission car has to get from the origin to a place 60 m ahead. Seconds until it has passed 20 m. */
function driveOut({ model = 'interceptor', solids = [], yaw = 0, before }: Way): number {
  const rig = new CollisionRig(rapier, { ground: { kind: 'flat' }, solids });
  const car = rig.roll(model, { x: 0, z: 0, yaw }, 0);
  before?.(rig, car);
  const sim = car.sim as RaycastVehicle;
  const hit = createRayHit();
  const driver = new PursuitDriver(sim, null, (x, y, z, dx, dz, half, max) => {
    let free = max;
    for (const side of [-half, 0, half])
      if (
        rig.engine.physics.castRay(
          x + dz * side,
          y + 0.75,
          z - dx * side,
          dx,
          0,
          dz,
          free,
          hit,
          SOLID,
          sim.body,
        )
      )
        free = Math.min(free, hit.distance);
    return free;
  });
  const orders = { ...emptyOrders(), kind: 'goto' as const, x: 0, z: 60, maxSpeed: 14 };
  rig.runUntil(45, () => {
    driver.drive(1 / 60, orders);
    return sim.body.translation().z > 20;
  });
  const seconds = rig.step / 60;
  rig.dispose();
  return seconds;
}

describe('REG-V11 AI drivers get free by themselves', () => {
  it('the way is open: no detours', () => {
    expect(driveOut({})).toBeLessThan(6);
  });

  // Before: it braked for the wall 2.5 m ahead and stood there for good, not "stuck" at all.
  it('something wide stands right in the way', () => {
    expect(driveOut({ solids: [across(0, 6, 1.6)] })).toBeLessThan(30);
  });

  it('a parked car stands in the way', () => {
    const blocked = (rig: CollisionRig): void => {
      rig.park('meridian', { x: 0.4, z: 9, yaw: 0 });
    };
    expect(driveOut({ before: blocked })).toBeLessThan(30);
  });

  it('the nose is against a wall beside the way', () => {
    expect(driveOut({ yaw: 0.9, solids: [across(2.5, 4, 1.5)] })).toBeLessThan(30);
  });

  it('a truck has something wide in its way', () => {
    expect(driveOut({ model: 'bulwark', solids: [across(0, 9, 1.6)] })).toBeLessThan(30);
  });
});

/** A pen of four walls, 1 m from a car at (0, 0) that faces +z. */
const PEN: Solid[] = [
  { at: [0, 1, 4], half: [2.4, 1, 0.3] },
  { at: [0, 1, -4], half: [2.4, 1, 0.3] },
  { at: [2.2, 1, 0], half: [0.3, 1, 4] },
  { at: [-2.2, 1, 0], half: [0.3, 1, 4] },
];

/** A car that means to drive on is shut in, the road is 40 m away. Where it is after `seconds`, and how long it was stuck. */
function shutIn(looking: 'at it' | 'away', seconds: number, inSight?: number): { x: number; stuck: number } {
  const rig = new CollisionRig(rapier, { ground: { kind: 'flat' }, solids: PEN });
  const { recovery } = rig.vehicles;
  recovery.roads = { nearest: (_x, _y, _z, _radius, accept) => accept(-40, 0, 0, 0) };
  const view = rig.engine.gfx.camera;
  view.position.set(20, 4, 60);
  view.lookAt(0, 1, looking === 'away' ? 120 : 0);
  view.updateMatrixWorld();
  const car = rig.roll('interceptor', { x: 0, z: 0 }, 0);
  car.sim.controls.wantsOn = true;
  let helped = 0;
  rig.run(seconds, () => {
    if (recovery.helpOut(car, inSight)) helped++;
  });
  expect(helped).toBeLessThanOrEqual(1);
  const result = { x: car.sim.body.translation().x, stuck: car.stuck };
  rig.dispose();
  return result;
}

describe('REG-V11 a jammed AI car is put back on the road', () => {
  // Before: `stuck` was only counted for the player's car.
  it('when the player does not see it', () => {
    const { x, stuck } = shutIn('away', 20);
    expect(x).toBeCloseTo(-40, 0);
    expect(stuck).toBeLessThan(8);
  });

  it('not before their eyes, unless it takes too long', () => {
    expect(shutIn('at it', 24).x).toBeCloseTo(0, 0);
    expect(shutIn('at it', 30, 25).x).toBeCloseTo(-40, 0);
  });
});

describe('REG-V11 traffic gets free', () => {
  /** A car of the traffic, knocked off its lane, with walls this far before and behind its middle (m). */
  function knockedAside(looking: 'at it' | 'away', ...walls: number[]) {
    const rig = new CollisionRig(rapier, { ground: { kind: 'city', x: 0, z: 0 }, population: true });
    const { traffic, crowd, net } = rig.population!;
    crowd.enabled = false;
    rig.engine.timeOfDay.set(12);
    const view = rig.engine.gfx.camera;
    view.position.set(0, 30, 0);
    const straight = (e: (typeof traffic.entries)[number]): boolean =>
      e.mode === 'physics' && e.vehicle.def.id === 'meridian' && net.length[e.car.lane] - e.car.s > 45;
    rig.runUntil(30, () => traffic.entries.some((e) => straight(e) && e.car.v > 5));
    const entry = traffic.entries.find(straight);
    given(entry !== undefined, 'a car drives here');
    traffic.options.maxCars = 1;
    for (const other of [...traffic.entries]) if (other !== entry) rig.vehicles.manager.remove(other.vehicle);
    const { body } = entry.sim;
    const p = net.sample(entry.car.lane, entry.car.s, createLanePoint());
    const yaw = Math.atan2(p.dx, p.dz) - 0.7;
    const [fx, fz] = [Math.sin(yaw), Math.cos(yaw)];
    const at = { x: p.x - p.dz * 1.2, y: body.translation().y, z: p.z + p.dx * 1.2 };
    for (const wall of walls)
      rig.engine.physics.createFixedBox({
        halfExtents: [1.2, 1, 0.3],
        position: [at.x + fx * wall, at.y + 1, at.z + fz * wall],
        rotation: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)],
      });
    body.setTranslation(at, true);
    body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
    body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    view.position.set(at.x - p.dx * 25, at.y + 6, at.z - p.dz * 25);
    const way = looking === 'at it' ? 1 : -1;
    view.lookAt(view.position.x + p.dx * way, view.position.y - 0.2, view.position.z + p.dz * way);
    view.updateMatrixWorld();
    return { rig, traffic, entry, at };
  }

  // Before: it pressed its nose against the wall for good.
  it('its nose is against a wall beside its lane: backs out and drives on', () => {
    const { rig, traffic, entry, at } = knockedAside('at it', 2.9);
    const freed = rig.runUntil(30, () => {
      const t = entry.sim.body.translation();
      return Math.hypot(t.x - at.x, t.z - at.z) > 20;
    });
    expect(freed).toBe(true);
    expect(traffic.entries).toContain(entry);
    rig.dispose();
  });

  it('walls before and behind it: gone if nobody sees it, else its driver leaves it', () => {
    for (const looking of ['away', 'at it'] as const) {
      const { rig, traffic, entry } = knockedAside(looking, 2.9, -2.9);
      const { manager } = rig.vehicles;
      expect(
        rig.runUntil(30, () => !traffic.entries.includes(entry)),
        looking,
      ).toBe(true);
      expect(manager.vehicles.includes(entry.vehicle), looking).toBe(looking === 'at it');
      expect(entry.vehicle.driver === 'none', looking).toBe(looking === 'at it');
      rig.dispose();
    }
  });
});

describe('REG-V11 being put back on its wheels repairs nothing', () => {
  // Before: every torn-off wheel was back on.
  it('a lost wheel stays lost, the rest of the damage too, and it can still drive away', () => {
    const rig = new CollisionRig(rapier, { ground: { kind: 'flat' } });
    const { manager, recovery } = rig.vehicles;
    const car = manager.spawn(vehicleModel('meridian'), 0, 0.02, 0, 0, { engineOn: true });
    const sim = car.sim as RaycastVehicle;
    sim.wheels[0].detached = true;
    sim.wheels[3].bend = 0.5;
    car.engineHealth = 400;
    car.harm.front = 0.6;
    lieDown(car, 'roof', 0, 0, 0, 0);
    rig.run(2);
    expect(recovery.right(car)).toBe('roll');
    rig.run(3);
    expect(car.attitude).toBe('wheels');
    expect(sim.wheels.map((w) => w.detached)).toEqual([true, false, false, false]);
    expect(sim.wheels[3].bend).toBe(0.5);
    expect(car.engineHealth).toBe(400);
    expect(car.harm.front).toBe(0.6);

    car.driver = 'npc';
    car.aiDriven = true;
    Object.assign(sim.controls, { throttle: 1, brake: 0, steer: 0, handbrake: false });
    sim.engineOn = true;
    rig.run(5);
    const { x, z } = sim.body.translation();
    expect(Math.hypot(x, z)).toBeGreaterThan(20);
    rig.dispose();
  });
});
