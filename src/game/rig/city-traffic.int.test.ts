import { beforeAll, describe, expect, it } from 'vitest';
import { given } from '../../core/testing/known-bug';
import { loadRapier, type Rapier } from '../../physics/rapier';
import { CollisionRig } from './collision-rig';

let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

interface Drive {
  /** Metres that cars with real physics drove. */
  readonly metres: number;
  /** Who hit what. */
  readonly crashes: string[];
  /**
   * Farthest anybody got from the middle of their lane (m), and who. Not in and right after the corners
   * between junctions that reach into each other: some are sharper than any car can turn.
   */
  readonly widest: number;
  readonly by: string;
}

/** The traffic of a morning around a place in the city, with nobody on foot to brake for. */
function watch(x: number, z: number, wetness: number, seconds: number): Drive {
  const rig = new CollisionRig(rapier, {
    ground: { kind: 'city', x, z, radius: 230 },
    population: true,
    wetness,
  });
  const { traffic, crowd, net } = rig.population!;
  crowd.enabled = false;
  rig.engine.timeOfDay.set(8);
  rig.engine.gfx.camera.position.set(x, 30, z);
  let metres = 0;
  let widest = 0;
  let by = '';
  /** Metres each car has driven since the last corner that is too sharp to follow. */
  const sinceCorner = new Map<number, number>();
  rig.run(seconds, () => {
    for (const { mode, car, vehicle, deviation } of traffic.entries) {
      if (mode !== 'physics') continue;
      metres += car.v / 60;
      const since = net.tightest[car.lane] < 8 ? 0 : (sinceCorner.get(car.id) ?? 15) + car.v / 60;
      sinceCorner.set(car.id, since);
      if (deviation <= widest || since < 15) continue;
      widest = deviation;
      by = `${vehicle.def.id} on lane ${car.lane}`;
    }
  });
  const crashes = rig
    .eventsOf('vehicle:impact')
    // Pushed up: a low car touched the road with its floor.
    .filter(({ data }) => data.ny < 0.6)
    .map(({ step, data }) => `${data.vehicle} into ${data.other} at ${(step / 60).toFixed(0)} s`);
  expect(traffic.sim.stats.redLightViolations).toBe(0);
  rig.dispose();
  return { metres, crashes, widest, by };
}

/** Corners, junctions close to each other, the ring road. */
const PLACES = [
  ['the harbour side of Meridian', 560, 430],
  ['the middle of Meridian', 0, 0],
  ['a ring road junction', 300, -300],
  ['west of the park', -300, 200],
  ['the docks', -520, -260],
] as const;

describe('P3-08: traffic plans with the grip there is', () => {
  // The armoured truck of the ring road junction ran 6 m wide on the wet road and into a wall.
  it.each(PLACES)(
    'two minutes of rain: %s',
    (_, x, z) => {
      const { metres, crashes, widest, by } = watch(x, z, 1, 120);
      given(metres > 1000, `cars drive here (${metres.toFixed(0)} m)`);
      expect(crashes).toEqual([]);
      expect(widest, by).toBeLessThan(2);
    },
    120_000,
  );

  it('nobody runs wide on a dry road either', () => {
    const { crashes, widest, by } = watch(300, -300, 0, 40);
    expect(crashes).toEqual([]);
    expect(widest, by).toBeLessThan(2);
  });
});
