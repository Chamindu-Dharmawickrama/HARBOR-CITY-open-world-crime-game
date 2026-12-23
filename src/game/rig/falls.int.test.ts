import { beforeAll, describe, expect, it } from 'vitest';
import type { NpcCharacter } from '../../characters/npc/npc-character';
import { given } from '../../core/testing/known-bug';
import { Rng } from '../../core/rng';
import { loadRapier, type Rapier } from '../../physics/rapier';
import { CollisionRig, heightAt, vehicleModel, type Ground, type Solid } from './collision-rig';
import { stateOf, throwOver, worst, type Fall } from './scenarios';
import { AUDIT, auditWorld } from './world-audit';

let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

type Throw = { who: NpcCharacter; velocity: readonly [number, number, number] };

/** Everybody was thrown, lay down on something and stood up again, all on real ground with room around them. */
function expectGoodFalls(falls: readonly Fall[]): void {
  given(
    falls.every((f) => f.stood),
    'everybody gets up again',
  );
  expect(worst(falls, 'INV-9'), 'deepest in the ground or in something').toBeLessThanOrEqual(AUDIT.overlap);
  expect(worst(falls, 'INV-10'), 'highest without support').toBeLessThanOrEqual(AUDIT.gap);
}

describe('REG-K04: nobody gets up under the ground or inside something', () => {
  const slope = (percent: number): readonly Fall[] => {
    const rig = new CollisionRig(rapier, { ground: { kind: 'slope', percent } });
    const rng = new Rng(`slope:${percent}`);
    // Forty people in all directions, as hard as a car at 30 km/h throws them.
    const people: Throw[] = Array.from({ length: 40 }, (_, i) => {
      const angle = (i / 40) * Math.PI * 2;
      const speed = rng.range(4, 8);
      return {
        who: rig.person({ x: (i - 20) * 4, z: 0 }),
        velocity: [Math.sin(angle) * speed, rng.range(2, 4), Math.cos(angle) * speed],
      };
    });
    rig.run(0.3);
    return throwOver(rig, people);
  };

  for (const percent of [0, 5, 10]) {
    it(`on a slope of ${percent} %`, () => {
      expectGoodFalls(slope(percent));
    });
  }

  it('beside and on top of a car', () => {
    const rig = new CollisionRig(rapier);
    const rng = new Rng('cars');
    const models = ['meridian', 'brisa', 'courier', 'brakker'];
    const people: Throw[] = Array.from({ length: 40 }, (_, i) => {
      const x = (i - 20) * 9;
      const model = models[i % models.length];
      rig.park(model, { x, z: 0, yaw: Math.PI / 2 });
      const start = -vehicleModel(model).width / 2 - 0.6;
      return {
        who: rig.person({ x: x + rng.range(-1, 1), z: start }),
        velocity: [0, rng.range(6, 8.5), rng.range(1.4, 2.4)],
      };
    });
    rig.run(1);
    const falls = throwOver(rig, people);
    given(falls.filter((f) => (f.lay?.y ?? 0) > 0.9).length > 5, 'some lie on top of a car');
    expectGoodFalls(falls);
    for (const { lay, up } of falls) {
      given(lay !== null && up !== null, 'they lay and stood');
      expect(up.y, 'they stand on the street').toBeLessThan(0.1);
      expect(Math.hypot(up.x - lay.x, up.z - lay.z), 'way to where they stand').toBeLessThan(3.3);
    }
  });

  it('whoever lies on a car falls off when it drives away', () => {
    const rig = new CollisionRig(rapier);
    const car = rig.park('brakker', { x: 0, z: 0 });
    const who = rig.person({ x: 0, y: 3, z: -0.3 });
    who.health = 0;
    rig.vehicles.npcs.knockDown(who, 0, 0, 0);
    given(
      rig.runUntil(12, () => who.state === 'dead'),
      'the body comes to rest',
    );
    given(who.downRoot.y > 0.8, 'it lies on the car');
    car.sim.body.setLinvel({ x: 0, y: 0, z: 6 }, true);
    rig.run(0.5);
    expect(who.ragdoll).not.toBeNull();
    rig.runUntil(12, () => who.state === 'dead');
    const audit = auditWorld({
      physics: rig.engine.physics,
      npcs: rig.vehicles.npcs,
      manager: rig.vehicles.manager,
    });
    expect(audit.filter((f) => f.rule === 'INV-10')).toEqual([]);
  });

  it('with no room to stand they stay down until there is', () => {
    // Under a low roof, wide enough on all sides.
    const roof: Solid = { at: [0, 1.4, 0], half: [6, 0.2, 6] };
    const rig = new CollisionRig(rapier, { solids: [roof] });
    const who = rig.person({ x: 0, z: 0 });
    rig.vehicles.npcs.knockDown(who, 0, 0, 1);
    given(
      rig.runUntil(10, () => who.state === 'down' && who.timer <= 0),
      'they lie',
    );
    who.getUp();
    expect(who.state).toBe('down');
    expect(who.timer).toBeGreaterThan(0);
  });

  it('beside a wall', () => {
    const wall: Solid = { at: [0, 3, 1.5], half: [100, 3, 0.5] };
    const rig = new CollisionRig(rapier, { solids: [wall] });
    const rng = new Rng('wall');
    const people: Throw[] = Array.from({ length: 40 }, (_, i) => ({
      who: rig.person({ x: (i - 20) * 4, z: 0 }),
      velocity: [rng.range(-3, 3), rng.range(1, 4), rng.range(3, 9)],
    }));
    rig.run(0.3);
    expectGoodFalls(throwOver(rig, people));
  });

  it('on a roof and over its edge', () => {
    const roof: Solid = { at: [0, 2, 0], half: [100, 2, 4] };
    const rig = new CollisionRig(rapier, { solids: [roof] });
    const rng = new Rng('roof');
    const people: Throw[] = Array.from({ length: 40 }, (_, i) => ({
      who: rig.person({ x: (i - 20) * 4, y: 4, z: 2 }),
      velocity: [0, rng.range(1, 3), rng.range(-4, 6)],
    }));
    rig.run(0.3);
    const falls = throwOver(rig, people);
    given(
      falls.some((f) => (f.up?.y ?? 9) < 1) && falls.some((f) => (f.up?.y ?? 0) > 3),
      'some fall over the edge and some stay on the roof',
    );
    expectGoodFalls(falls);
  });

  /** The deepest the player stands after being thrown in eight directions. */
  const playerFalls = (ground: Ground): number => {
    const rig = new CollisionRig(rapier, { ground, player: { x: 0, z: 0 } });
    const { player } = rig;
    given(player !== null, 'the rig has a player');
    rig.run(1);
    let deepest = 0;
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2;
      player.motor.teleport(0, heightAt(ground, 0) + 0.05, 0);
      rig.run(0.3);
      given(player.knockdown(Math.sin(angle) * 7, 3, Math.cos(angle) * 7), 'the player is thrown over');
      given(
        rig.runUntil(14, () => player.downState === 'none'),
        'the player gets up',
      );
      const feet = player.motor.position;
      deepest = Math.max(deepest, heightAt(ground, feet.z) - feet.y);
      player.vitals.health = 100;
    }
    return deepest;
  };

  it('the player on level ground', () => {
    expect(playerFalls({ kind: 'flat' })).toBeLessThanOrEqual(AUDIT.overlap);
  });

  it('the player on a slope of 10 %', () => {
    expect(playerFalls({ kind: 'slope', percent: 10 })).toBeLessThanOrEqual(AUDIT.overlap);
  });

  /** The player comes back to life where a vehicle stands: how far that throws it, and what is left of its engine. */
  const respawnInto = (model: string): { moved: number; engine: number } => {
    const rig = new CollisionRig(rapier, { player: { x: 8, z: 0 } });
    const { player } = rig;
    given(player !== null, 'the rig has a player');
    const vehicle = rig.park(model, { x: 0, z: 0 });
    rig.run(1);
    const start = stateOf(vehicle).position;
    player.respawn({ x: 0, y: 0, z: 0, yaw: 0 });
    let moved = 0;
    rig.run(5, () => {
      const { x, y, z } = stateOf(vehicle).position;
      moved = Math.max(moved, Math.hypot(x - start.x, y - start.y, z - start.z));
    });
    given(!player.placing, 'the player is back');
    const { physics } = rig.engine;
    const { npcs, manager } = rig.vehicles;
    expect(auditWorld({ physics, npcs, manager, player, playerView: rig.playerView })).toEqual([]);
    return { moved, engine: stateOf(vehicle).engine };
  };

  it('a player who respawns where a sedan stands leaves it alone', () => {
    const { moved, engine } = respawnInto('meridian');
    expect(moved).toBeLessThan(0.05);
    expect(engine).toBe(1);
  });

  it('a player who respawns where a bus stands leaves it alone', () => {
    expect(respawnInto('linewalker').moved).toBeLessThan(0.05);
  });
});

describe('REG-C01: nobody hangs in the air', () => {
  it('when twelve people are thrown at once', () => {
    const rig = new CollisionRig(rapier);
    const { npcs } = rig.vehicles;
    const people = Array.from({ length: 12 }, (_, i) => rig.person({ x: (i - 6) * 1.2, z: 0 }));
    rig.run(0.3);
    let hanging = 0;
    people.forEach((who, i) => {
      npcs.knockDown(who, (i - 6) * 0.4, 5, 6);
      rig.run(1 / 60);
    });
    rig.run(3, () => {
      const audit = auditWorld({ physics: rig.engine.physics, npcs, manager: rig.vehicles.manager });
      hanging = Math.max(hanging, audit.filter((f) => f.rule === 'INV-10').length);
    });
    given(
      people.every((who) => who.knockdowns > 0),
      'all twelve are thrown',
    );
    expect(hanging, 'people without support at the same time').toBe(0);
  });

  it('one more than there are ragdolls sinks down first, then gets the first that is free', () => {
    const rig = new CollisionRig(rapier);
    const { npcs } = rig.vehicles;
    npcs.maxRagdolls = 3;
    const people = Array.from({ length: 4 }, (_, i) => rig.person({ x: i * 2, z: 0 }));
    rig.run(0.3);
    for (const who of people) npcs.knockDown(who, 0, 5, 4);
    const last = people[3];
    expect(last.state).toBe('dying');
    expect(last.alive).toBe(true);
    given(
      rig.runUntil(8, () => last.ragdoll !== null),
      'a ragdoll is free',
    );
    expect(npcs.activeRagdolls).toBeLessThanOrEqual(3);
    given(
      rig.runUntil(12, () => last.state === 'down' && last.timer <= 0),
      'they lie',
    );
    last.getUp();
    rig.run(1.5);
    expect(last.state).toBe('idle');
    expect(last.animator.collapse).toBe(0);
  });

  it('whoever loses the car under them falls as soon as a ragdoll is free', () => {
    const rig = new CollisionRig(rapier);
    const { npcs } = rig.vehicles;
    const car = rig.park('brakker', { x: 0, z: 0 });
    const who = rig.person({ x: 0, y: 3, z: -0.3 });
    who.health = 0;
    npcs.knockDown(who, 0, 0, 0);
    given(
      rig.runUntil(12, () => who.state === 'dead'),
      'the body lies',
    );
    given(who.downRoot.y > 0.8, 'it lies on the car');
    // The only ragdoll is taken by someone in the air.
    npcs.maxRagdolls = 1;
    const other = rig.person({ x: 8, z: 0 });
    npcs.knockDown(other, 0, 6, 0);
    car.sim.body.setLinvel({ x: 0, y: 0, z: 6 }, true);
    rig.run(0.2);
    given(who.ragdoll === null, 'none is free yet');
    expect(
      rig.runUntil(6, () => who.ragdoll !== null),
      'the body falls',
    ).toBe(true);
    given(
      rig.runUntil(12, () => who.state === 'dead'),
      'the body lies again',
    );
    expect(who.downRoot.y).toBeLessThan(0.1);
  });

  it('a body in the air that nobody sees is set down at once for the next one', () => {
    const rig = new CollisionRig(rapier);
    const { npcs } = rig.vehicles;
    npcs.maxRagdolls = 1;
    const { camera } = rig.engine.gfx;
    npcs.shadowViewer = camera;
    // The camera looks north, both are thrown behind it.
    camera.position.set(0, 1.7, 0);
    camera.quaternion.identity();
    const [first, second] = [rig.person({ x: 0, z: 12 }), rig.person({ x: 3, z: 8 })];
    rig.run(0.3);
    npcs.knockDown(first, 0, 6, 3);
    rig.run(0.4);
    npcs.knockDown(second, 0, 5, 3);
    expect(second.ragdoll).not.toBeNull();
    expect(first.state).toBe('down');
    rig.run(0.1);
    const audit = auditWorld({ physics: rig.engine.physics, npcs, manager: rig.vehicles.manager });
    expect(audit).toEqual([]);
  });
});
