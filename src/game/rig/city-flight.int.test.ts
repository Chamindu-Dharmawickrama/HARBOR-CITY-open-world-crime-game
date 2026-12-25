import { beforeAll, describe, expect, it } from 'vitest';
import type { Pedestrian } from '../../ai/pedestrians/pedestrian';
import { Rng } from '../../core/rng';
import { given } from '../../core/testing/known-bug';
import { createRayHit } from '../../physics/physics-world';
import { loadRapier, type Rapier } from '../../physics/rapier';
import { CollisionRig } from './collision-rig';
import { testCity } from './test-city';

let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
  testCity();
});

/** Streets with people on them. */
function streets(x: number, y: number, z: number): { rig: CollisionRig; peds: readonly Pedestrian[] } {
  const rig = new CollisionRig(rapier, {
    ground: { kind: 'city', x, z, radius: 130 },
    population: true,
    hour: 17,
  });
  rig.engine.gfx.camera.position.set(x, y + 1.7, z);
  const crowd = rig.population?.crowd;
  given(crowd !== undefined, 'the streets have people');
  rig.run(8);
  return { rig, peds: crowd.peds };
}

const PLACES: Record<'meridian' | 'linden' | 'gantry', [number, number, number]> = {
  meridian: [560, 4, 430],
  linden: [-181, 8.4, -421],
  gantry: [-592, 3, 151],
};

describe('REG-N04: whoever is attacked runs away from the attacker', () => {
  it('at least 90 % of the first steps lead away, whichever side the punch comes from', () => {
    const rng = new Rng('punches');
    let away = 0;
    let hits = 0;
    for (const place of [PLACES.meridian, PLACES.linden, PLACES.gantry]) {
      const { rig, peds } = streets(...place);
      const hit = peds
        .filter((p) => p.awake && p.crossing < 0)
        .map((p) => {
          const side = rng.range(-Math.PI, Math.PI);
          const from = { x: p.pos.x + Math.sin(side), z: p.pos.z + Math.cos(side) };
          const attacker = rig.person({ ...from, y: p.pos.y });
          rig.engine.bus.emit('combat:hit', {
            target: p.npc.entity,
            attacker: attacker.entity,
            byPlayer: false,
            weapon: 'fists',
            damage: 6,
            zone: 'torso',
            killed: false,
            // Where the blow landed, on the near side of the chest.
            x: p.pos.x + Math.sin(side) * 0.2,
            y: p.pos.y + 1.3,
            z: p.pos.z + Math.cos(side) * 0.2,
          });
          return { p, from, d: 1 };
        });
      rig.run(1.5);
      for (const { p, from, d } of hit) {
        if (!peds.includes(p)) continue;
        hits++;
        if (Math.hypot(p.pos.x - from.x, p.pos.z - from.z) > d + 1) away++;
      }
      rig.dispose();
    }
    given(hits >= 60, `enough people were attacked (${hits})`);
    expect(away / hits, `${away} of ${hits}`).toBeGreaterThanOrEqual(0.9);
  });
});

describe('fleeing and shelter', () => {
  it('ten seconds after a shot those who ran are farther away or out of sight, and some hide', () => {
    const { rig, peds } = streets(...PLACES.meridian);
    const at = peds.reduce((a, b) =>
      Math.hypot(a.pos.x - 560, a.pos.z - 430) < Math.hypot(b.pos.x - 560, b.pos.z - 430) ? a : b,
    );
    const shot = { x: at.pos.x + 2, y: at.pos.y + 1.4, z: at.pos.z };
    const before = new Map(peds.map((p) => [p, Math.hypot(p.pos.x - shot.x, p.pos.z - shot.z)]));
    rig.engine.bus.emit('combat:shot', { ...shot, weapon: 'pistol', shooter: -1, loudness: 70 });
    const did = new Map<Pedestrian, string>();
    rig.run(10, () => {
      for (const p of peds) if (p.mind.reaction && !did.has(p)) did.set(p, p.mind.reaction);
    });
    const ran = [...did].filter(([p, r]) => peds.includes(p) && (r === 'flee' || r === 'hide'));
    given(ran.length >= 8, `enough people ran (${ran.length})`);
    const safe = ran.filter(([p]) => {
      const d = Math.hypot(p.pos.x - shot.x, p.pos.z - shot.z);
      return d > (before.get(p) ?? 0) + 5 || !rig.population?.crowd.sees(shot, p);
    });
    expect(safe.length / ran.length).toBeGreaterThanOrEqual(0.9);
    expect([...did.values()]).toContain('hide');
    rig.dispose();
  });

  it('somebody beside a parked van goes behind it, and the van is between them and the danger', () => {
    const rig = new CollisionRig(rapier, { crowd: { x: 0, z0: -60, z1: 60, people: 0 } });
    const van = rig.park('haul', { x: 4, z: 6 });
    const crowd = rig.crowd;
    const npc = rig.pedestrian({ x: 0, z: 3 });
    const p = crowd?.pedestrianOf(npc);
    given(crowd !== null && p !== undefined, 'somebody stands there');
    rig.run(0.5);
    const danger = { x: -14, z: 0 };
    const at = crowd.shelterFor(p, danger.x, danger.z);
    given(at !== null, 'there is a place to hide');
    expect(at.kind).toBe('car');
    p.threat.x = danger.x;
    p.threat.z = danger.z;
    const dx = at.x - danger.x;
    const dz = at.z - danger.z;
    const d = Math.hypot(dx, dz);
    const hit = createRayHit();
    rig.engine.physics.castRay(danger.x, 1, danger.z, dx / d, 0, dz / d, d, hit);
    expect(hit.collider?.parent()?.handle).toBe(van.sim.body.handle);
    rig.dispose();
  });

  it('in a shopping street people near an entrance hide in it', () => {
    const { rig, peds } = streets(...PLACES.meridian);
    const crowd = rig.population?.crowd;
    given(crowd !== undefined, 'there are people');
    const kinds = new Set<string>();
    for (const p of peds)
      for (let a = 0; a < 6; a++) {
        p.shelterSince = -Infinity;
        const at = crowd.shelterFor(p, p.pos.x + Math.sin(a) * 9, p.pos.z + Math.cos(a) * 9);
        if (at) kinds.add(at.kind);
      }
    expect([...kinds].sort()).toEqual(expect.arrayContaining(['corner', 'door']));
    rig.dispose();
  });
});
