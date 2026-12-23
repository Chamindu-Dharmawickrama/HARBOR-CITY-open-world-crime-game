import { beforeAll, describe, expect, it } from 'vitest';
import type { NpcCharacter } from '../../characters/npc/npc-character';
import { given, knownBug } from '../../core/testing/known-bug';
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

/** Everybody was thrown, lay down and stood up again. */
function completed(falls: readonly Fall[]): readonly Fall[] {
  given(
    falls.every((f) => f.stood),
    'everybody gets up again',
  );
  return falls;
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
    return completed(throwOver(rig, people));
  };

  it('on level ground', () => {
    const falls = slope(0);
    expect(worst(falls, 'INV-9')).toBe(0);
    expect(worst(falls, 'INV-10')).toBe(0);
  });

  for (const percent of [5, 10]) {
    knownBug(`on a slope of ${percent} %`, () => {
      expect(worst(slope(percent), 'INV-9')).toBeLessThanOrEqual(AUDIT.overlap);
    });
  }

  knownBug('beside and on top of a car', () => {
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
    expect(worst(completed(throwOver(rig, people)), 'INV-9')).toBeLessThanOrEqual(AUDIT.overlap);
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
    expect(worst(completed(throwOver(rig, people)), 'INV-9')).toBeLessThanOrEqual(AUDIT.overlap);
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
    const falls = completed(throwOver(rig, people));
    given(
      falls.some((f) => (f.up?.y ?? 9) < 1) && falls.some((f) => (f.up?.y ?? 0) > 3),
      'some fall over the edge and some stay on the roof',
    );
    expect(worst(falls, 'INV-9')).toBeLessThanOrEqual(AUDIT.overlap);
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

  knownBug('the player on a slope of 10 %', () => {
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
    return { moved, engine: stateOf(vehicle).engine };
  };

  it('a player who respawns where a sedan stands leaves it alone', () => {
    const { moved, engine } = respawnInto('meridian');
    expect(moved).toBeLessThan(0.05);
    expect(engine).toBe(1);
  });

  knownBug('a player who respawns where a bus stands leaves it alone', () => {
    expect(respawnInto('linewalker').moved).toBeLessThan(0.05);
  });
});

describe('REG-C01: nobody hangs in the air', () => {
  knownBug('when twelve people are thrown at once', () => {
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
});
