import { beforeAll, describe, expect, it } from 'vitest';
import { given } from '../../core/testing/known-bug';
import { ALL_GROUPS, Group, interactionGroups } from '../../physics/collision-groups';
import { PhysicsWorld } from '../../physics/physics-world';
import { loadRapier, type Rapier } from '../../physics/rapier';
import type { RaycastVehicle } from '../../vehicles/sim/raycast-vehicle';
import { CollisionRig, type RigOptions } from './collision-rig';
import { crash } from './scenarios';
import { PICTURE_ORDER, SIMULATION_ORDER } from './system-order';
import { auditWorld, type AuditFinding } from './world-audit';

let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

const BUSY: RigOptions = {
  props: [{ type: 'bin', x: 1.2, z: 12 }],
  crowd: { x: 0, z0: -60, z1: 60, people: 12 },
  player: { x: 20, z: 0 },
};

describe('REG-Q01: the collision rig', () => {
  it("runs the game's systems in the game's order", () => {
    const { fixed, render } = new CollisionRig(rapier, BUSY).engine.scheduler.describe();
    expect(fixed).toEqual(SIMULATION_ORDER);
    expect(render).toMatchObject(PICTURE_ORDER);
  });

  it('PV-10: the same run twice gives the same result', () => {
    const run = (): unknown => {
      const rig = new CollisionRig(rapier, { ...BUSY, seed: 5 });
      const car = rig.roll('meridian', { x: 0, z: -20 }, 14);
      const thrown = rig.person({ x: 5, z: 0 });
      rig.vehicles.npcs.knockDown(thrown, 2, 3, 6);
      rig.run(6);
      const p = car.sim.body.translation();
      return {
        car: [p.x, p.y, p.z, car.engineHealth],
        people: rig.vehicles.npcs.npcs.map((n) => [n.motor.position.x, n.motor.position.z, n.state]),
        events: rig.events.map((e) => `${e.step} ${e.type}`),
      };
    };
    const first = run();
    expect(run()).toEqual(first);
  });

  it('takes sixty steps per simulated second whatever the display does', () => {
    for (const hz of [20, 60, 144]) {
      const rig = new CollisionRig(rapier, { hz });
      const from = rig.step;
      rig.run(2);
      expect(Math.abs(rig.step - from - 120), `${hz} Hz`).toBeLessThanOrEqual(3);
    }
  });

  it('a person standing, a parked car and a player are where the test put them', () => {
    const rig = new CollisionRig(rapier, { player: { x: 5, z: 5 } });
    const npc = rig.person({ x: -5, z: 0 });
    const car = rig.park('meridian', { x: 0, z: 0, yaw: 1 });
    rig.run(2);
    expect(npc.motor.position.x).toBeCloseTo(-5, 1);
    expect(npc.motor.position.y).toBeCloseTo(0, 1);
    expect(rig.player?.motor.position.x).toBeCloseTo(5, 1);
    expect(rig.player?.placing).toBe(false);
    expect(car.sim.body.translation().x).toBeCloseTo(0, 1);
    expect(car.engineHealth).toBe(car.def.durability);
  });
});

describe('the audit finds what is wrong', () => {
  const audit = (rig: CollisionRig): AuditFinding[] =>
    auditWorld({ physics: rig.engine.physics, npcs: rig.vehicles.npcs, manager: rig.vehicles.manager });

  it('and nothing in a quiet world', () => {
    const rig = new CollisionRig(rapier, { ...BUSY, solids: [{ at: [10, 2, 0], half: [1, 2, 1] }] });
    rig.park('meridian', { x: 6, z: 10 });
    rig.run(3, () => expect(audit(rig)).toEqual([]));
  });

  it('INV-9: somebody under the ground, somebody inside a wall', () => {
    const rig = new CollisionRig(rapier, { solids: [{ at: [10, 2, 0], half: [1, 2, 1] }] });
    const sunk = rig.person({ x: 0, z: 0 });
    const walled = rig.person({ x: 5, z: 0 });
    rig.run(0.2);
    sunk.motor.teleport(0, -0.4, 0);
    walled.motor.teleport(10, 0, 0);
    const found = audit(rig);
    expect(found.map((f) => [f.rule, f.who])).toEqual([
      ['INV-9', `person ${sunk.entity}`],
      ['INV-9', `person ${walled.entity}`],
    ]);
    expect(found[0].amount).toBeCloseTo(0.4, 1);
  });

  it('INV-10: a body that hangs in the air', () => {
    const rig = new CollisionRig(rapier);
    const npc = rig.person({ x: 0, z: 0 });
    rig.vehicles.npcs.knockDown(npc, 0, 2, 4);
    given(
      rig.runUntil(10, () => npc.state === 'down'),
      'they lie',
    );
    expect(audit(rig)).toEqual([]);
    npc.view.root.position.y += 1;
    expect(audit(rig)).toEqual([expect.objectContaining({ rule: 'INV-10' })]);
  });

  it('INV-1: a wheel that turns on a standing car', () => {
    const rig = new CollisionRig(rapier);
    const car = rig.park('meridian', { x: 0, z: 0 });
    rig.run(1);
    (car.sim as RaycastVehicle).wheels[2].omega = 3;
    expect(audit(rig)).toEqual([expect.objectContaining({ rule: 'INV-1', who: `vehicle ${car.id}` })]);
  });

  it('INV-14: a body without a finite place', () => {
    const rig = new CollisionRig(rapier);
    const car = rig.park('meridian', { x: 0, z: 0 });
    car.sim.body.setLinvel({ x: NaN, y: 0, z: 0 }, true);
    expect(audit(rig).map((f) => f.rule)).toContain('INV-14');
  });
});

/** What Phase 1 to 3 build on. An update of Rapier that changes one of these must be noticed here. */
describe('abilities of the physics engine that the game relies on', () => {
  it('PV-1: contact points and impulses explain the change of speed', () => {
    const rig = new CollisionRig(rapier, { solids: [{ at: [0, 2, 10], half: [10, 2, 1] }] });
    const car = rig.roll('meridian', { x: 0, z: 0 }, 14);
    const { world, contacts } = rig.engine.physics;
    const { body } = car.sim;
    let speed = 0;
    let impulse = 0;
    let change = 0;
    let points = 0;
    let normalZ = 0;
    rig.run(1, () => {
      const [touch] = contacts.touches;
      if (touch && points === 0) {
        change = speed - body.linvel().z;
        world.contactPairsWith(body.collider(0), (other) =>
          world.contactPair(body.collider(0), other, (manifold) => {
            normalZ = manifold.normal().z;
            points += manifold.numContacts();
            for (let i = 0; i < manifold.numContacts(); i++) impulse += manifold.contactImpulse(i);
          }),
        );
        expect(touch.impulse).toBeCloseTo(impulse, 0);
      }
      speed = body.linvel().z;
    });
    expect(points).toBeGreaterThanOrEqual(2);
    expect(Math.abs(normalZ)).toBeCloseTo(1, 2);
    expect(impulse / (body.mass() * change)).toBeGreaterThan(0.95);
    expect(impulse / (body.mass() * change)).toBeLessThan(1.05);
  });

  it('a contact event tells the direction of the force', () => {
    const physics = new PhysicsWorld(rapier);
    const { world } = physics;
    world.gravity = { x: 0, y: 0, z: 0 };
    physics.createFixedBox({ halfExtents: [5, 5, 0.5], position: [0, 0, 5] });
    const body = physics.createDynamicBox({
      halfExtents: [0.5, 0.5, 0.5],
      position: [0, 0, 0],
      linearVelocity: [0, 0, 10],
    });
    const collider = body.collider(0);
    collider.setActiveEvents(rapier.ActiveEvents.CONTACT_FORCE_EVENTS);
    collider.setContactForceEventThreshold(1);
    const events = new rapier.EventQueue(true);
    const directions: { x: number; y: number; z: number }[] = [];
    for (let i = 0; i < 60; i++) {
      world.step(events);
      events.drainContactForceEvents((e) => directions.push({ ...e.maxForceDirection() }));
    }
    expect(directions.length).toBeGreaterThan(0);
    expect(Math.abs(directions[0].z)).toBeCloseTo(1, 2);
  });

  it('solver groups let a car feel nothing of a person who still feels the car', () => {
    const run = (person: number, car: number): { car: number; touched: boolean } => {
      const physics = new PhysicsWorld(rapier);
      const { world } = physics;
      world.gravity = { x: 0, y: 0, z: 0 };
      const heavy = world.createRigidBody(rapier.RigidBodyDesc.dynamic());
      world.createCollider(rapier.ColliderDesc.cuboid(1, 1, 2).setDensity(100).setSolverGroups(car), heavy);
      const walker = world.createRigidBody(
        rapier.RigidBodyDesc.kinematicPositionBased().setTranslation(0, 0, -4),
      );
      const capsule = world.createCollider(
        rapier.ColliderDesc.capsule(0.5, 0.3).setSolverGroups(person),
        walker,
      );
      let touched = false;
      for (let i = 0; i < 120; i++) {
        walker.setNextKinematicTranslation({ x: 0, y: 0, z: -4 + i * 0.025 });
        world.step();
        world.contactPairsWith(capsule, () => (touched = true));
      }
      return { car: heavy.translation().z, touched };
    };
    const everyone = interactionGroups(ALL_GROUPS, ALL_GROUPS);
    expect(run(everyone, everyone).car).toBeGreaterThan(0.5);
    const apart = run(
      interactionGroups(Group.CHARACTER, ALL_GROUPS & ~Group.VEHICLE),
      interactionGroups(Group.VEHICLE, ALL_GROUPS),
    );
    expect(apart).toEqual({ car: 0, touched: true });
  });

  it('ball joints accept limits and a motor on each axis', () => {
    /**
     * Rapier has both for ball joints, but its JavaScript side offers them only half: the limits on the
     * raw joint set, the motor on a class whose methods have to be borrowed.
     */
    interface Axes {
      readonly handle: number;
      configureMotorPosition(axis: number, target: number, stiffness: number, damping: number): void;
      rawSet: { jointSetLimits(handle: number, axis: number, min: number, max: number): void };
    }
    const lender = rapier.SphericalImpulseJoint.prototype as unknown as Axes;
    const ANGULAR_X = 3;
    /** Turn of a hanging arm (rad) that is thrown to the side. */
    const swing = (prepare: (joint: Axes) => void): number => {
      const { world } = new PhysicsWorld(rapier);
      world.gravity = { x: 0, y: 0, z: 0 };
      const trunk = world.createRigidBody(rapier.RigidBodyDesc.fixed());
      const arm = world.createRigidBody(
        rapier.RigidBodyDesc.dynamic()
          .setTranslation(0, -0.5, 0)
          .setAngvel({ x: 3, y: 0, z: 0 })
          .setLinvel(0, 0, -1.5),
      );
      world.createCollider(rapier.ColliderDesc.cuboid(0.1, 0.4, 0.1), arm);
      const joint = world.createImpulseJoint(
        rapier.JointData.spherical({ x: 0, y: 0, z: 0 }, { x: 0, y: 0.5, z: 0 }),
        trunk,
        arm,
        true,
      );
      prepare(joint as unknown as Axes);
      let furthest = 0;
      for (let i = 0; i < 60; i++) {
        world.step();
        const q = arm.rotation();
        furthest = Math.max(furthest, 2 * Math.atan2(Math.hypot(q.x, q.y, q.z), Math.abs(q.w)));
      }
      return furthest;
    };
    expect(swing(() => undefined)).toBeGreaterThan(2);
    expect(
      swing((j) => j.rawSet.jointSetLimits(j.handle, ANGULAR_X, -0.5, 0.5)),
      'limit',
    ).toBeLessThan(0.7);
    expect(
      swing((j) => lender.configureMotorPosition.call(j, ANGULAR_X, 0, 40, 8)),
      'motor',
    ).toBeLessThan(1);
  });
});

describe('a crash report', () => {
  it('describes the crash that happened', () => {
    const r = crash(rapier, { speed: 15, into: { kind: 'car', model: 'brisa' } });
    expect(r.felt).toBe(true);
    expect(r.before.speed).toBeCloseTo(15, 0);
    expect(r.after.speed).toBeLessThan(12);
    expect(r.otherBefore?.speed).toBeLessThan(0.1);
    expect(r.otherAfter?.speed).toBeGreaterThan(3);
  });
});
