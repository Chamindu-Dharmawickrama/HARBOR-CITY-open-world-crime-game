import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { Pose } from '../../characters/anim/pose';
import { BALL_JOINTS, type BallJointSpec } from '../../characters/ragdoll/anatomy';
import { BONE_INDEX, type BoneName } from '../../characters/rig/skeleton-def';
import { given } from '../../core/testing/known-bug';
import { Rng } from '../../core/rng';
import { loadRapier, type Rapier } from '../../physics/rapier';
import { CollisionRig } from './collision-rig';

let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

const DEG = Math.PI / 180;
const JOINTS = Object.entries(BALL_JOINTS) as [BoneName, BallJointSpec][];

const middle = new THREE.Quaternion();
const turn = new THREE.Quaternion();

/** How far a joint is beyond its limits in a pose (deg, 0 = within). */
function beyond(pose: Pose, bone: BoneName, spec: BallJointSpec): number {
  const [x, y, z] = spec.middle;
  middle.setFromEuler(new THREE.Euler(x * DEG, y * DEG, z * DEG)).invert();
  const o = BONE_INDEX[bone] * 4;
  turn.set(pose.rot[o], pose.rot[o + 1], pose.rot[o + 2], pose.rot[o + 3]).premultiply(middle);
  const sign = turn.w < 0 ? -1 : 1;
  const angles = [turn.x, turn.y, turn.z].map((q) => Math.abs((2 * Math.asin(q * sign)) / DEG));
  return Math.max(0, ...angles.map((a, i) => a - spec.reach[i]));
}

const median = (values: readonly number[]): number =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

interface Falls {
  /** Per joint: the furthest beyond its limits in each fall (deg). */
  worst: Map<BoneName, number[]>;
  /** Until each could act again (s). */
  back: number[];
}

/** Sixteen people are thrown over in all directions, from a shove to a hit by a car at 35 km/h: unhurt, or dead. */
function sixteenFalls(dead: boolean): Falls {
  const rig = new CollisionRig(rapier);
  const { npcs } = rig.vehicles;
  npcs.maxRagdolls = 16;
  const rng = new Rng('joints');
  const people = Array.from({ length: 16 }, (_, i) => rig.person({ x: (i - 8) * 5, z: 0, yaw: i }));
  rig.run(0.3);
  people.forEach((who, i) => {
    if (dead) who.health = 0;
    const speed = 2 + (i / 15) * 8;
    const angle = rng.range(0, Math.PI * 2);
    npcs.knockDown(who, Math.sin(angle) * speed, rng.range(1, 3), Math.cos(angle) * speed);
  });
  const worst = new Map(JOINTS.map(([bone]) => [bone, people.map(() => 0)]));
  const back = people.map(() => 0);
  const start = rig.step;
  const pose = new Pose();
  rig.runUntil(14, () => {
    people.forEach((who, i) => {
      if (who.ragdoll) {
        who.ragdoll.writePose(pose, 0, 0, 0, 0);
        for (const [bone, spec] of JOINTS) {
          const seen = worst.get(bone)!;
          seen[i] = Math.max(seen[i], beyond(pose, bone, spec));
        }
      }
      if (who.state === 'down' && who.timer <= 0) who.getUp();
      if (!who.knockedDown && back[i] === 0) back[i] = (rig.step - start) / 60;
    });
    return dead ? people.every((who) => who.state === 'dead') : back.every((t) => t > 0);
  });
  given(dead || back.every((t) => t > 0), 'everybody gets up again');
  given(!dead || people.every((who) => who.state === 'dead'), 'the dead come to rest');
  return { worst, back };
}

describe('REG-C02: bodies bend like bodies', () => {
  let falls: Falls;
  let dead: Falls;
  beforeAll(() => {
    falls = sixteenFalls(false);
    dead = sixteenFalls(true);
    if (!import.meta.env.VITE_SHOW_BUGS) return;
    for (const f of [falls, dead])
      console.warn(
        [...f.worst].map(([bone, seen]) => `${bone} ${seen.map((a) => a.toFixed(0)).join(' ')}`).join('\n'),
        '\nback after',
        f.back.map((t) => t.toFixed(1)).join(' '),
      );
  });

  it('joints go at most 15° beyond their limits (median of 16 falls)', () => {
    for (const { worst } of [falls, dead])
      for (const [bone, seen] of worst) expect(median(seen), bone).toBeLessThanOrEqual(15);
  });

  it('people who are not hurt act again after 3 s (median)', () => {
    expect(median(falls.back)).toBeLessThanOrEqual(3);
  });
});
