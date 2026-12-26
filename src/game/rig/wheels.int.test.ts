import { beforeAll, describe, expect, it } from 'vitest';
import { given } from '../../core/testing/known-bug';
import { GRAVITY, type RaycastVehicle } from '../../vehicles/sim/raycast-vehicle';
import { Group, interactionGroups } from '../../physics/collision-groups';
import { loadRapier, type Rapier } from '../../physics/rapier';
import type { VehicleInstance } from '../../vehicles/vehicle-manager';
import { CollisionRig, vehicleModel } from './collision-rig';

let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

const wheelsOf = (v: VehicleInstance): RaycastVehicle['wheels'] => (v.sim as RaycastVehicle).wheels;
/** What the wheels of a vehicle carry, in kg. */
const carried = (v: VehicleInstance): number =>
  wheelsOf(v).reduce((sum, { load }) => sum + load, 0) / GRAVITY;
const asleep = (v: VehicleInstance): boolean => v.sim.body.isSleeping();

describe('REG-V12 a vehicle on top of another', () => {
  /** `upper` is put down on the roof of `lower`; 10 s later. */
  function stack(upper: string, lower: string) {
    const rig = new CollisionRig(rapier, { ground: { kind: 'flat' } });
    const below = rig.park(lower, { x: 0, z: 0 });
    const above = rig.park(upper, { x: 0, y: vehicleModel(lower).height + 0.05, z: 0 });
    rig.run(10);
    return { rig, below, above };
  }

  // Before: wheels pushed their own vehicle up and nothing down. The van felt 0 kg of the sedan on its roof.
  it.each([
    ['meridian', 'courier'],
    ['brisa', 'linewalker'],
    ['brisa', 'haul'],
    ['sprint', 'linewalker'],
  ])('%s on %s: the lower one feels its weight, and both come to rest', (upper, lower) => {
    const { rig, below, above } = stack(upper, lower);
    given(above.sim.body.translation().y > vehicleModel(lower).height / 2, 'it stands on the other');
    const weight = below.def.mass + above.def.mass;
    expect(carried(below) / weight).toBeGreaterThan(0.95);
    expect(carried(below) / weight).toBeLessThan(1.05);
    expect([asleep(below), asleep(above)]).toEqual([true, true]);
    rig.dispose();
  });

  it('drives off below it: the upper one does not stay in the air', () => {
    const { rig, below, above } = stack('brisa', 'linewalker');
    given(asleep(below) && asleep(above), 'both are at rest');
    const { controls } = below.sim as RaycastVehicle;
    (below.sim as RaycastVehicle).engineOn = true;
    below.driver = 'npc';
    below.aiDriven = true;
    Object.assign(controls, { throttle: 1, brake: 0, steer: 0, handbrake: false });
    rig.run(8);
    const [a, b] = [below.sim.body.translation(), above.sim.body.translation()];
    expect(a.z).toBeGreaterThan(20);
    expect(Math.abs(b.z - a.z) < 5 || b.y < 1).toBe(true);
    rig.dispose();
  });
});

describe('REG-V12 wheels over something loose', () => {
  interface Crossing {
    /** Steps in which a wheel stood on it, and how far it lifted one (m). */
    steps: number;
    lifted: number;
    /** Highest the car came, its lowest speed after the start (share). */
    height: number;
    slowest: number;
  }

  /** A sedan drives straight on at `speed`; what lies in its left track begins 4 m ahead of its middle. */
  function cross(rig: CollisionRig, speed: number): Crossing {
    const car = rig.roll('meridian', { x: 0, z: -3 }, speed);
    const { body, controls, wheels } = car.sim as RaycastVehicle;
    const rest = wheels.map((w) => w.compression);
    const out: Crossing = { steps: 0, lifted: 0, height: 0, slowest: 1 };
    rig.runUntil(8, () => {
      const v = body.linvel().z;
      controls.throttle = v < speed ? 0.25 : 0;
      wheels.forEach((w, i) => {
        if (!w.on) return;
        out.steps++;
        out.lifted = Math.max(out.lifted, w.compression - rest[i]);
      });
      out.height = Math.max(out.height, body.translation().y);
      if (v > 0) out.slowest = Math.min(out.slowest, v / speed);
      return body.translation().z > 14;
    });
    return out;
  }

  // Before: the wheel went through it as if it were not there.
  it.each([2, 10, 20])('a flat 20 kg slab at %d m/s lifts the wheel and stays where it is', (speed) => {
    const rig = new CollisionRig(rapier, { ground: { kind: 'flat' } });
    const { world } = rig.engine.physics;
    const slab = world.createRigidBody(rapier.RigidBodyDesc.dynamic().setTranslation(0.78, 0.07, 4));
    const groups = interactionGroups(Group.DEBRIS, 0xffff);
    world.createCollider(
      rapier.ColliderDesc.cuboid(0.35, 0.06, 0.35).setMass(20).setCollisionGroups(groups),
      slab,
    );
    rig.run(1);
    const { steps, lifted, height, slowest } = cross(rig, speed);
    expect(steps).toBeGreaterThan(1);
    expect(lifted).toBeGreaterThan(0.07);
    expect(lifted).toBeLessThan(0.14);
    expect(height).toBeLessThan(0.12);
    expect(slowest).toBeGreaterThan(0.8);
    const { x, z } = slab.translation();
    expect(Math.hypot(x - 0.78, z - 4)).toBeLessThan(0.5);
    rig.dispose();
  });

  // Before: whoever had come to rest on the road was only a picture, and cars drove through it.
  it('somebody who lies on the road', () => {
    const rig = new CollisionRig(rapier, { ground: { kind: 'flat' } });
    const { npcs } = rig.vehicles;
    const person = rig.person({ x: 0.36, z: 4 });
    person.health = 0;
    npcs.knockDown(person, 0.8, 0, 0);
    given(
      rig.runUntil(6, () => person.liesStill),
      'they come to rest',
    );
    const from = { ...person.feet };
    given(Math.abs(from.x - 0.75) < 0.3, 'they lie across the track of the wheels');
    const { steps, height, slowest } = cross(rig, 6);
    expect(steps).toBeGreaterThan(0);
    expect(height).toBeLessThan(0.3);
    expect(slowest).toBeGreaterThan(0.6);
    expect(Math.hypot(person.feet.x - from.x, person.feet.z - from.z)).toBeGreaterThan(0.2);
    given(
      rig.runUntil(12, () => person.liesStill),
      'they come to rest again',
    );
    rig.dispose();
  });

  it('a car beside them does not move them, parked or passing by', () => {
    const rig = new CollisionRig(rapier, { ground: { kind: 'flat' } });
    const person = rig.person({ x: 0.36, z: 4 });
    person.health = 0;
    rig.vehicles.npcs.knockDown(person, 0.8, 0, 0);
    given(
      rig.runUntil(6, () => person.liesStill),
      'they come to rest',
    );
    const { x } = person.feet;
    rig.park('meridian', { x: x + 2.4, z: 4 });
    const passing = rig.roll('meridian', { x: x - 2.4, z: -6 }, 8);
    const falls = person.knockdowns;
    rig.run(3);
    given(passing.sim.body.translation().z > 8, 'the other car has passed');
    expect(person.knockdowns).toBe(falls);
    rig.dispose();
  });
});
