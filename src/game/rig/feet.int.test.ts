import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import type { NpcCharacter } from '../../characters/npc/npc-character';
import { buildNearDetail } from '../../characters/rig/character-mesh';
import { BONE_INDEX } from '../../characters/rig/skeleton-def';
import { given } from '../../core/testing/known-bug';
import { loadRapier, type Rapier } from '../../physics/rapier';
import { CollisionRig } from './collision-rig';

let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

const SOLE = [new THREE.Vector3(0, -0.08, -0.05), new THREE.Vector3(0, -0.08, 0.128)];
const RISE = 0.1;
const point = new THREE.Vector3();
const turned = new THREE.Quaternion();

function comeClose(npc: NpcCharacter): void {
  buildNearDetail(npc.view.rig);
  npc.view.setDetail(true);
}

/** Height over the slope of heel and ball of one foot (m). */
function sole(npc: NpcCharacter, foot: 'footL' | 'footR'): [heel: number, ball: number] {
  const { view } = npc;
  view.boneRotation(BONE_INDEX[foot], turned);
  return SOLE.map((place) => {
    view.bonePosition(BONE_INDEX[foot], point);
    point.add(place.clone().multiplyScalar(view.scale).applyQuaternion(turned));
    return point.y - point.z * RISE;
  }) as [number, number];
}

describe('REG-C07: feet of people nearby on a slope of 10 %', () => {
  it('someone on their own feet, whichever way they look', () => {
    const rig = new CollisionRig(rapier, { ground: { kind: 'slope', percent: RISE * 100 } });
    const people = [0, 1.2, 2.4, 3.6, 4.8].map((yaw, i) => rig.person({ x: i * 3, y: 0, z: 0, yaw }));
    for (const npc of people) comeClose(npc);
    rig.run(3, () => people.forEach((npc) => npc.poseNow()));
    for (const npc of people)
      for (const foot of ['footL', 'footR'] as const)
        for (const h of sole(npc, foot)) expect(Math.abs(h)).toBeLessThan(0.02);
  });

  it('people walking along the sidewalk', () => {
    const rig = new CollisionRig(rapier, {
      ground: { kind: 'slope', percent: RISE * 100 },
      crowd: { x: 0, z0: -60, z1: 60, people: 8 },
    });
    const { npcs } = rig.vehicles.npcs;
    let walked = 0;
    let bad = 0;
    let steps = 0;
    rig.run(8, () => {
      for (const npc of npcs) {
        comeClose(npc);
        npc.poseNow();
        if (rig.step < 180 || npc.motor.speed < 0.8) continue;
        walked++;
        for (const foot of ['footL', 'footR'] as const) {
          const [heel, ball] = sole(npc, foot);
          // One end of a standing foot is on the ground; flat means both are.
          if (Math.min(heel, ball) > 0.03) continue;
          steps++;
          if (Math.min(heel, ball) < -0.03) bad++;
        }
      }
    });
    given(walked > 500, `people walk (${walked})`);
    expect(steps).toBeGreaterThan(walked * 0.9);
    expect(bad / steps).toBeLessThan(0.02);
  });
});
