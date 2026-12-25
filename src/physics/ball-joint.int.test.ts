import type { RigidBody } from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import { BallJoint, type TurnAxis } from './ball-joint';
import { PhysicsWorld } from './physics-world';
import { loadRapier, type Rapier } from './rapier';

let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

const DEG = Math.PI / 180;
const LEVEL = { x: 0, y: 0, z: 0, w: 1 };

/** An arm of 3 kg and 0.6 m that hangs down from a block in the air. */
function arm(frame = LEVEL): { physics: PhysicsWorld; child: RigidBody; joint: BallJoint } {
  const physics = new PhysicsWorld(rapier);
  const { world } = physics;
  const parent = world.createRigidBody(rapier.RigidBodyDesc.fixed().setTranslation(0, 5, 0));
  const child = world.createRigidBody(
    rapier.RigidBodyDesc.dynamic().setTranslation(0, 5, 0).setCanSleep(false),
  );
  world.createCollider(
    rapier.ColliderDesc.capsule(0.2, 0.05).setTranslation(0, -0.3, 0).setMass(3).setCollisionGroups(0),
    child,
  );
  const joint = new BallJoint(rapier, world, parent, child, { x: 0, y: 0, z: 0 }, frame);
  return { physics, child, joint };
}

/** Angle about one axis (deg), as `BallJoint` counts it. */
function angle(child: RigidBody, axis: TurnAxis): number {
  const q = child.rotation();
  return (2 * Math.asin(q[axis] * Math.sign(q.w || 1))) / DEG;
}

function run(physics: PhysicsWorld, seconds: number, each?: () => void): void {
  for (let t = 0; t < seconds; t += 1 / 60) {
    physics.step();
    each?.();
  }
}

describe('ball joint: what the library has to keep doing', () => {
  it.each(['x', 'y', 'z'] as const)('limits hold about %s, each side its own', (axis) => {
    for (const side of [1, -1]) {
      const { physics, child, joint } = arm();
      joint.limit(axis, -20 * DEG, 50 * DEG);
      let far = 0;
      run(physics, 2, () => {
        // Turned harder than gravity pulls back.
        child.resetTorques(true);
        child.addTorque({ x: 0, y: 0, z: 0, [axis]: side * 15 }, true);
        far = angle(child, axis);
      });
      expect(far).toBeGreaterThan(side > 0 ? 47 : -25);
      expect(far).toBeLessThan(side > 0 ? 55 : -17);
      physics.dispose();
    }
  });

  it('without limits it turns freely', () => {
    const { physics, child } = arm();
    let far = 0;
    run(physics, 1, () => {
      child.resetTorques(true);
      child.addTorque({ x: 0, y: 0, z: 15 }, true);
      far = Math.max(far, angle(child, 'z'));
    });
    expect(far).toBeGreaterThan(120);
    physics.dispose();
  });

  it('angles count from the frame', () => {
    // The frame is turned forward by 40°: a range of ±10° about it holds the arm up there.
    const { physics, child, joint } = arm({ x: Math.sin(-20 * DEG), y: 0, z: 0, w: Math.cos(-20 * DEG) });
    joint.limit('x', -10 * DEG, 10 * DEG);
    run(physics, 2);
    expect(angle(child, 'x')).toBeGreaterThan(-33);
    expect(angle(child, 'x')).toBeLessThan(-26);
    physics.dispose();
  });

  it.each(['x', 'y', 'z'] as const)('a muscle holds an angle about %s, a weak one gives way', (axis) => {
    for (const strength of [60, 1]) {
      const { physics, child, joint } = arm();
      joint.pull(axis, 60 * DEG, 120, 8, strength);
      run(physics, 3, () => {
        child.resetTorques(true);
        // Nothing hangs on a twist: something has to turn against it.
        if (axis === 'y') child.addTorque({ x: 0, y: -4, z: 0 }, true);
      });
      if (strength > 10) expect(Math.abs(angle(child, axis) - 60)).toBeLessThan(12);
      else expect(angle(child, axis)).toBeLessThan(30);
      physics.dispose();
    }
  });

  it('a muscle without stiffness only slows, one with nothing at all lets go', () => {
    const swing = (damping: number): number => {
      const { physics, child, joint } = arm();
      joint.limit('y', 0, 0);
      joint.pull('x', 0, 0, damping, 1e3);
      child.setAngvel({ x: 6, y: 0, z: 0 }, true);
      child.setLinvel({ x: 0, y: 0, z: -1.8 }, true);
      let far = 0;
      run(physics, 1, () => (far = Math.max(far, angle(child, 'x'))));
      physics.dispose();
      return far;
    };
    const free = swing(0);
    expect(free).toBeGreaterThan(50);
    expect(swing(3)).toBeLessThan(free * 0.6);
  });
});
