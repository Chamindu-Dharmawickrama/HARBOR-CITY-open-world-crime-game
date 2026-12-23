import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { emptyBlast } from '../../combat/explosions';
import { emptyShotHit } from '../../combat/hitscan';
import { weaponById } from '../../content/weapons';
import { given } from '../../core/testing/known-bug';
import { loadRapier, type Rapier } from '../../physics/rapier';
import { BONE_INDEX } from '../../characters/rig/skeleton-def';
import { RaycastVehicle, type WheelState } from '../../vehicles/sim/raycast-vehicle';
import type { VehicleInstance } from '../../vehicles/vehicle-manager';
import { CollisionRig } from './collision-rig';
import { crash, KMH, stateOf } from './scenarios';

let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

/**
 * Compares what is drawn with a straight line between two steps. `simulated` reads the values of the
 * simulation after a step, `drawn` what the picture shows. Returns the largest difference.
 */
function drawingError(
  rig: CollisionRig,
  seconds: number,
  simulated: () => number[],
  drawn: () => number[],
): number {
  let before = simulated();
  let now = before;
  let error = 0;
  // Until the first step it is not known what was there before.
  let steps = 0;
  rig.engine.scheduler.addRender({
    name: 'measure',
    phase: 'render',
    renderUpdate: ({ alpha }) => {
      if (steps === 0) return;
      const picture = drawn();
      error = Math.max(
        error,
        Math.hypot(...picture.map((x, i) => x - (before[i] + (now[i] - before[i]) * alpha))),
      );
    },
  });
  rig.run(seconds, () => {
    steps++;
    before = now;
    now = simulated();
  });
  return error;
}

const point = new THREE.Vector3();

/** A car rolling at 15 m/s and its front left wheel. */
function rolling(hz: number): { rig: CollisionRig; car: VehicleInstance; wheel: WheelState; r: number } {
  const rig = new CollisionRig(rapier, { hz });
  const car = rig.roll('meridian', { x: 0, z: 0 }, 15);
  rig.run(0.1);
  given(car.sim instanceof RaycastVehicle, 'it has wheels');
  return { rig, car, wheel: car.sim.wheels[0], r: car.def.wheelRadius };
}

describe('REG-R01: movement is as smooth as the screen', () => {
  for (const hz of [90, 144]) {
    it(`a body thrown at 8 m/s, drawn ${hz} times a second`, () => {
      const rig = new CollisionRig(rapier, { hz });
      const npc = rig.person({ x: 0, z: 0 });
      rig.run(0.3);
      rig.vehicles.npcs.knockDown(npc, 0, 3, 8);
      const { ragdoll } = npc;
      given(ragdoll !== null, 'the body falls');
      const error = drawingError(
        rig,
        0.4,
        () => {
          const p = ragdoll.bodies[0].translation();
          return [p.x, p.y, p.z];
        },
        () => npc.view.bonePosition(BONE_INDEX.hips, point).toArray(),
      );
      expect(error).toBeLessThan(0.01);
    });

    // Both are measured as distances along the tread, so that 1 cm means the same as above.
    it(`the front wheels turning in, drawn ${hz} times a second`, () => {
      const { rig, car, wheel, r } = rolling(hz);
      car.sim.controls.steer = 1;
      const hub = car.view.shadowCaster.skeleton.bones[car.view.model.hubBones[0]];
      const error = drawingError(
        rig,
        0.25,
        () => [wheel.steer * r],
        () => [2 * Math.atan2(hub.quaternion.y, hub.quaternion.w) * r],
      );
      given(Math.abs(wheel.steer) > 0.1, 'the wheels turn in');
      expect(error).toBeLessThan(0.01);
    });

    it(`a wheel rolling at 15 m/s, drawn ${hz} times a second`, () => {
      const { rig, car, wheel, r } = rolling(hz);
      const spin = car.view.shadowCaster.skeleton.bones[car.view.model.wheelBones[0]];
      const error = drawingError(
        rig,
        0.12,
        () => [wheel.rotation * r],
        () => {
          // The bone knows no full turns: take the one next to the simulated angle.
          const angle = 2 * Math.atan2(spin.quaternion.x, spin.quaternion.w);
          return [(angle + 2 * Math.PI * Math.round((wheel.rotation - angle) / (2 * Math.PI))) * r];
        },
      );
      expect(error).toBeLessThan(0.01);
    });

    it(`a grenade in the air, drawn ${hz} times a second`, () => {
      const rig = new CollisionRig(rapier, { hz });
      const grenade = weaponById('grenade');
      given(grenade !== undefined, 'there is a grenade');
      const p = rig.combat.world.projectiles.throw(grenade, 0, 1.6, 0, 0, 6, 12, -1, 'player');
      given(p !== null, 'it is thrown');
      const error = drawingError(
        rig,
        0.5,
        () => {
          const t = p.body.translation();
          return [t.x, t.y, t.z];
        },
        () => p.mesh.position.toArray(),
      );
      expect(error).toBeLessThan(0.01);
    });
  }

  it('a car, drawn 90 times a second', () => {
    const rig = new CollisionRig(rapier, { hz: 90 });
    const car = rig.roll('meridian', { x: 0, z: 0 }, 20);
    const error = drawingError(
      rig,
      0.5,
      () => {
        const p = car.sim.body.translation();
        return [p.x, p.y, p.z];
      },
      () => car.view.root.position.toArray(),
    );
    expect(error).toBeLessThan(0.01);
  });
});

describe('REG-R02: the result does not depend on the display', () => {
  /** Someone runs past at about 5 m/s; the same step is looked at with few and with many pictures. */
  const runner = (hz: number): CollisionRig => {
    const rig = new CollisionRig(rapier, { hz });
    const npc = rig.person({ x: 0, z: 0 });
    npc.threat.x = 0;
    npc.threat.z = -5;
    npc.state = 'flee';
    npc.timer = 10;
    rig.run(1.5);
    given(npc.motor.speed > 3, 'the person runs');
    return rig;
  };

  it('the same bullets hit someone who runs', () => {
    const shoot = (hz: number): { zones: Float32Array; hits: string } => {
      const rig = runner(hz);
      const { targets, hitscan } = rig.combat.world;
      const { z } = rig.vehicles.npcs.npcs[0].motor.position;
      const shot = emptyShotHit();
      // A row of shots from the side at chest height, 4 cm apart.
      const hits = Array.from({ length: 30 }, (_, i) => {
        hitscan.cast(10, 1.2, z + (i - 15) * 0.04, -1, 0, 0, 20, null, shot);
        return shot.kind === 'character' ? 'x' : '.';
      }).join('');
      return { zones: targets.list[0].hitboxes.data, hits };
    };
    const fast = shoot(144);
    const slow = shoot(20);
    given(fast.hits.includes('x') && fast.hits.includes('.'), 'some bullets hit and some miss');
    // The swing of arms and legs follows the speed at each picture while someone speeds up: 2.4 cm apart.
    const apart = fast.zones.map((x, i) => Math.abs(x - slow.zones[i]));
    expect(Math.max(...apart), 'difference of the hit zones').toBeLessThan(0.03);
    // So at most the bullet at the edge of a limb tells them apart.
    const differ = [...fast.hits].filter((hit, i) => hit !== slow.hits[i]);
    expect(differ.length, `${fast.hits} / ${slow.hits}`).toBeLessThanOrEqual(1);
  });

  it('the same blast hurts someone who runs just as much', () => {
    const damage = (hz: number): number => {
      const rig = runner(hz);
      const [npc] = rig.vehicles.npcs.npcs;
      const { z } = npc.motor.position;
      rig.combat.world.explosions.detonate({ ...emptyBlast(), x: 0, y: 0.5, z: z + 5, effects: false });
      return 100 - npc.health;
    };
    const fast = damage(144);
    given(fast > 5 && fast < 95, 'the person is hurt but alive');
    expect(damage(20)).toBeCloseTo(fast, 1);
  });

  it('PV-7: a crash ends the same way at 30, 60, 90 and 144 pictures and in slow motion', () => {
    const end = (options: { hz?: number; timeScale?: number }): unknown => {
      const r = crash(rapier, { speed: 50 * KMH, into: { kind: 'wall', overlap: 0.4 }, ...options });
      const { position, glass, engine } = stateOf(r.vehicle);
      return { position, glass, engine };
    };
    const normal = end({});
    for (const hz of [30, 90, 144]) expect(end({ hz }), `${hz} Hz`).toEqual(normal);
    expect(end({ timeScale: 0.25 }), 'slow motion').toEqual(normal);
  });
});

describe('several people appearing at once', () => {
  it('get their detailed bodies one per frame, the nearest first', () => {
    const rig = new CollisionRig(rapier, { hz: 60 });
    const { npcs } = rig.vehicles;
    npcs.shadowViewer = rig.engine.gfx.camera;
    rig.engine.gfx.camera.position.set(0, 1.7, 0);
    const people = [12, 4, 8, npcs.detailDistance + 5].map((z) => rig.person({ x: 0, z }));
    const detailed = (): boolean[] => people.map((p) => p.view.near);
    expect(detailed()).toEqual([false, false, false, false]);
    rig.run(1 / 60);
    expect(detailed()).toEqual([false, true, false, false]);
    rig.run(1 / 60);
    expect(detailed()).toEqual([false, true, true, false]);
    rig.run(0.5);
    expect(detailed()).toEqual([true, true, true, false]);
  });
});
