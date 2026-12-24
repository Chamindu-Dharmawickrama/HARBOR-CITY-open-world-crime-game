import { beforeAll, describe, expect, it } from 'vitest';
import { given } from '../../core/testing/known-bug';
import { Group, interactionGroups } from '../../physics/collision-groups';
import { loadRapier, type Rapier } from '../../physics/rapier';
import type { DistrictId } from '../../world/gen/types';
import { CollisionRig, type Solid } from './collision-rig';
import { KMH } from './scenarios';
import { testCity, type TestCity } from './test-city';

let rapier: Rapier;
let city: TestCity;
beforeAll(async () => {
  rapier = await loadRapier();
  city = testCity();
});

const FURNITURE = interactionGroups(0xffff, Group.PROP);
const WALLS = interactionGroups(0xffff, Group.WORLD);
/** A body has a radius of 0.3 m; an overlap of a few centimetres is a brush of the shoulder. */
const CORE = 0.23;

/** The middle of the busiest part of a district: the block with most sidewalk around it. */
function busyPlace(district: DistrictId): { x: number; y: number; z: number } {
  const { sidewalks } = city.model.layout;
  const own = sidewalks.filter((n) => city.model.terrain.districtAt(n.x, n.z) === district);
  given(own.length > 100, `${district} has sidewalks`);
  let best = own[0];
  let most = 0;
  for (let i = 0; i < own.length; i += 7) {
    const near = own.filter((n) => Math.hypot(n.x - own[i].x, n.z - own[i].z) < 70).length;
    if (near <= most) continue;
    most = near;
    best = own[i];
  }
  return best;
}

describe('REG-N03: nobody walks through anything solid', () => {
  for (const district of ['meridian', 'linden', 'gantry'] as const) {
    it(`60 s of walking in ${district}`, () => {
      const at = busyPlace(district);
      const rig = new CollisionRig(rapier, {
        ground: { kind: 'city', x: at.x, z: at.z, radius: 150 },
        population: true,
        hour: 17,
      });
      const crowd = rig.population?.crowd;
      given(crowd !== undefined, 'the streets have people');
      rig.engine.gfx.camera.position.set(at.x, at.y + 1.7, at.z);
      rig.run(3);
      given(crowd.count > 15, 'the streets are full');
      const inside = new Map<number, number>();
      let walked = 0;
      let samples = 0;
      rig.run(60, () => {
        if (rig.step % 6 !== 0) return;
        for (const p of crowd.peds) {
          if (p.npc.knockedDown) continue;
          samples++;
          walked += Math.hypot(p.vx, p.vz) / 10;
          const { x, y, z } = p.pos;
          const { physics } = rig.engine;
          // On a bench or with the back against a wall they touch it: there, and nowhere else.
          if (p.perch && Math.hypot(p.perch.frontX - x, p.perch.frontZ - z) < 0.65) continue;
          // Kerbs of up to 0.7 m on slopes are part of the ground (W-09); a wall is higher.
          if (
            physics.overlapsSphere(x, y + 0.5, z, CORE, FURNITURE) ||
            physics.overlapsSphere(x, y + 1.3, z, CORE, WALLS)
          )
            inside.set(p.slot, (inside.get(p.slot) ?? 0) + 1);
        }
      });
      given(walked > 1000, 'they walk');
      expect(
        inside.size,
        `${inside.size} people went through something in ${walked.toFixed(0)} m, ${samples}`,
      ).toBe(0);
      rig.dispose();
    });
  }
});

describe('REG-N03: jumping aside', () => {
  /** Somebody stands 0.7 m to one side of the middle of a car that comes at 50 km/h, with a wall on that side. */
  const besideWall = (offset: number, wall: Solid): { deepest: number; dodged: boolean; hit: boolean } => {
    const rig = new CollisionRig(rapier, { solids: [wall], crowd: { x: 0, z0: -60, z1: 60, people: 0 } });
    const npc = rig.pedestrian({ x: offset, z: 0, yaw: Math.PI });
    rig.run(0.5);
    rig.roll('meridian', { x: 0, z: -22 }, 50 * KMH);
    let deepest = -Infinity;
    rig.run(3, () => {
      const { x } = npc.motor.position;
      const face = wall.at[0] - Math.sign(wall.at[0]) * wall.half[0];
      deepest = Math.max(deepest, (x - face) * Math.sign(face) + 0.3);
    });
    const report = { deepest, dodged: (rig.crowd?.stats.dodges ?? 0) > 0, hit: npc.knockdowns > 0 };
    rig.dispose();
    return report;
  };

  for (const side of [1, -1]) {
    it(`beside a wall on the ${side > 0 ? 'left' : 'right'} they never end up in it`, () => {
      const r = besideWall(0.5 * side, { at: [side * 3, 3, 0], half: [1.6, 3, 30] });
      given(r.dodged, 'they jump');
      expect(r.deepest).toBeLessThan(0.05);
    });
  }

  it('with a wall right beside them they jump to the free side and are not hit', () => {
    const r = besideWall(0.3, { at: [3, 3, 0], half: [2.2, 3, 30] });
    given(r.dodged, 'they jump');
    expect(r.deepest).toBeLessThan(0.05);
    expect(r.hit).toBe(false);
  });
});
