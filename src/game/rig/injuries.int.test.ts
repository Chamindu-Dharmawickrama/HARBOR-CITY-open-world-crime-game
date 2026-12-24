import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import type { NpcCharacter } from '../../characters/npc/npc-character';
import { BONE_INDEX, BONES, type BoneName } from '../../characters/rig/skeleton-def';
import { hitboxBone } from '../../combat/hitboxes/hitbox-set';
import { emptyHit } from '../../combat/targets';
import { given } from '../../core/testing/known-bug';
import { loadRapier, type Rapier } from '../../physics/rapier';
import { CollisionRig } from './collision-rig';
import { KMH } from './scenarios';

let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

const LEGS = { left: 'upperLegL', right: 'upperLegR' } as const;
const joint = new THREE.Vector3();

/** A pistol bullet through the thigh. */
function shootLeg(rig: CollisionRig, npc: NpcCharacter, side: keyof typeof LEGS): void {
  const hit = emptyHit();
  hit.weapon = 'pistol';
  hit.damage = 16;
  hit.zone = 'leg';
  while (hitboxBone(hit.hitbox < 0 ? 0 : hit.hitbox) !== LEGS[side]) hit.hitbox++;
  hit.dz = 1;
  hit.push = 1.5;
  rig.combat.targetOf(npc)?.applyHit(hit, { dealt: 0, killed: false, knockedDown: false });
  given(npc.health < 100 && npc.alive, 'the bullet hits');
}

/** Is this foot on the ground, with the heel or with the ball? */
function stands(npc: NpcCharacter, heel: BoneName, ball: BoneName): boolean {
  const { view } = npc;
  const above = (bone: BoneName): number =>
    (view.bonePosition(BONE_INDEX[bone], joint).y - view.root.position.y) / view.scale;
  return above(heel) < 0.085 || above(ball) < 0.025;
}

/** Share of the time each foot bears weight, and the speed they reach, from 2 s after the hit until 10 s. */
function gaitOf(rig: CollisionRig, npc: NpcCharacter): { left: number; right: number; speed: number } {
  const down = { left: 0, right: 0 };
  let steps = 0;
  let speed = 0;
  rig.run(2);
  rig.run(8, () => {
    if (npc.motor.speed < 0.6) return;
    npc.poseNow();
    if (stands(npc, 'footL', 'toesL')) down.left++;
    if (stands(npc, 'footR', 'toesR')) down.right++;
    speed += npc.motor.speed;
    steps++;
  });
  given(steps > 240, `they walk or run (${steps} steps)`);
  return { left: down.left / steps, right: down.right / steps, speed: speed / steps };
}

/** Someone on the pavement is hit by a sedan at 35 km/h and survives. */
function runOver(people: number): { rig: CollisionRig; hurt: NpcCharacter; downFor: () => number } {
  const rig = new CollisionRig(rapier, { crowd: { x: 0, z0: -40, z1: 40, people: 0 } });
  const hurt = rig.pedestrian({ x: 0, z: 6 });
  hurt.health = 100;
  for (let i = 0; i < people; i++) rig.pedestrian({ x: 3 + i, z: 14 + i, yaw: Math.PI });
  rig.run(0.5);
  const car = rig.roll('meridian', { x: 0, z: 0 }, 35 * KMH);
  given(
    rig.runUntil(3, () => hurt.knockedDown),
    'the car hits them',
  );
  car.sim.controls.brake = 1;
  given(hurt.alive, 'they survive');
  const start = rig.step;
  return {
    rig,
    hurt,
    downFor: () => {
      rig.runUntil(120, () => !hurt.knockedDown || !hurt.alive);
      return (rig.step - start) / 60;
    },
  };
}

describe('REG-C05: people get hurt', () => {
  it.each(['left', 'right'] as const)('shot in the %s leg while walking, they limp off', (side) => {
    const rig = new CollisionRig(rapier, { crowd: { x: 0, z0: -120, z1: 120, people: 6 } });
    rig.run(3);
    const npc = rig.vehicles.npcs.npcs.find((n) => n.motor.speed > 1 && Math.abs(n.motor.position.z) < 60);
    given(npc !== undefined, 'somebody walks');
    shootLeg(rig, npc, side);
    const { left, right, speed } = gaitOf(rig, npc);
    const [bad, good] = side === 'left' ? [left, right] : [right, left];
    // The hurt leg is spared, and nobody runs on it.
    expect(bad).toBeLessThan(good * 0.8);
    expect(speed).toBeLessThan(3.5);
    expect(npc.knockedDown).toBe(false);
  });

  it('a driver who runs for it does so on one good leg', () => {
    const run = (shot: boolean): number => {
      const rig = new CollisionRig(rapier);
      const npc = rig.person({ x: 0, z: 0 });
      npc.ejectAndFlee(0, 0, 0, 0, 0, -5);
      rig.run(1.2);
      if (shot) shootLeg(rig, npc, 'left');
      return gaitOf(rig, npc).speed;
    };
    expect(run(true)).toBeLessThan(run(false) * 0.7);
  });

  it('badly hurt they stay down until they can get up again, and limp then', () => {
    const { rig, hurt, downFor } = runOver(0);
    const seconds = downFor();
    expect(hurt.alive).toBe(true);
    expect(seconds).toBeGreaterThan(20);
    expect(seconds).toBeLessThan(90);
    rig.run(1);
    expect(gaitOf(rig, hurt).speed).toBeLessThan(3.5);
  });

  it('a target to practise on takes the same shot standing, until it dies', () => {
    /** Two shots in the head: standing after the first, standing after the second? */
    const shoot = (sturdy: boolean): boolean[] => {
      const rig = new CollisionRig(rapier);
      const npc = rig.person({ x: 0, z: 0 });
      npc.handTo('nobody');
      npc.sturdy = sturdy;
      const hit = emptyHit();
      Object.assign(hit, { weapon: 'pistol', damage: 60, zone: 'head', hitbox: 0, dz: 1, push: 1.5 });
      const standing = [0, 1].map(() => {
        rig.combat.targetOf(npc)?.applyHit(hit, { dealt: 0, killed: false, knockedDown: false });
        rig.run(1);
        return npc.alive && !npc.knockedDown;
      });
      given(npc.health < 100, 'the bullets hit');
      rig.dispose();
      return standing;
    };
    expect(shoot(true)).toEqual([true, false]);
    expect(shoot(false)).toEqual([false, false]);
  });

  it('with help they are back on their feet sooner', () => {
    expect(runOver(3).downFor()).toBeLessThan(runOver(0).downFor() * 0.8);
  });

  it('lying there they rest on the ground, call for help, and some drag themselves away', () => {
    const rig = new CollisionRig(rapier, {
      solids: [{ at: [0, 1, 9], half: [60, 1, 0.2] }],
    });
    const people = Array.from({ length: 16 }, (_, i) => {
      const npc = rig.person({ x: i * 5 - 40, z: 6.5, yaw: (i * Math.PI) / 4 });
      npc.handTo('nobody');
      npc.injury.blow(i % 2 ? 'legL' : 'legR', 0.3);
      npc.injury.severe = true;
      return npc;
    });
    // One after the other: only so many bodies tumble at a time.
    for (const [i, npc] of people.entries()) {
      rig.vehicles.npcs.knockDown(npc, 0, 0.3, i % 4 < 2 ? 1.8 : -1.8);
      rig.run(0.6);
    }
    rig.run(3);
    const start = people.map((n) => ({ ...n.downRoot }));
    const called = new Set<NpcCharacter>();
    let deepest = Infinity;
    let jump = 0;
    const last = people.map(() => new THREE.Vector3());
    let first = true;
    rig.run(16, () => {
      for (const [i, npc] of people.entries()) {
        if (npc.state !== 'down') continue;
        if (npc.calling) called.add(npc);
        npc.poseNow();
        for (const bone of BONES)
          if (bone !== 'root') deepest = Math.min(deepest, npc.view.bonePosition(BONE_INDEX[bone], joint).y);
        npc.view.bonePosition(BONE_INDEX.head, joint);
        if (!first) jump = Math.max(jump, joint.distanceTo(last[i]));
        last[i].copy(joint);
      }
      first = false;
    });
    const moved = people.map((n, i) => Math.hypot(n.downRoot.x - start[i].x, n.downRoot.z - start[i].z));
    expect(called.size).toBeGreaterThan(10);
    expect(deepest).toBeGreaterThan(-0.02);
    expect(jump * 60, 'speed of a head (m/s)').toBeLessThan(2);
    expect(moved.filter((d) => d > 1).length).toBeGreaterThan(1);
    expect(Math.max(...moved)).toBeLessThan(6);
    // Nobody crawls into the wall.
    expect(Math.max(...people.map((n) => n.downRoot.z))).toBeLessThan(8.8);
    rig.runUntil(60, () => people.every((n) => !n.knockedDown));
    expect(people.filter((n) => n.knockedDown).length).toBe(0);
    rig.dispose();
  });
});
