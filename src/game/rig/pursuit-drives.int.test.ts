import { beforeAll, describe, expect, it } from 'vitest';
import { createLanePoint } from '../../ai/traffic/lane-network';
import { given } from '../../core/testing/known-bug';
import { loadRapier, type Rapier } from '../../physics/rapier';
import { emptyLocation } from '../../police/lane-router';
import { emptyOrders, PursuitDriver } from '../../police/pursuit-driver';
import type { RaycastVehicle } from '../../vehicles/sim/raycast-vehicle';
import { CollisionRig } from './collision-rig';
import { testCity, type TestCity } from './test-city';

let rapier: Rapier;
let city: TestCity;
beforeAll(async () => {
  rapier = await loadRapier();
  city = testCity();
});

/** From, to (x, z). */
const DRIVES = [
  [560, 430, 0, 0],
  [0, 0, 300, -300],
  [300, -300, -300, 200],
  [-300, 200, 560, 430],
] as const;

interface Drives {
  readonly hits: number;
  /** Farthest from the route (m), on average over the drives. */
  readonly wide: number;
  /** Highest speed (m/s). */
  readonly top: number;
}

/** A police car drives through the empty city as fast as it can, 45 s on each drive. */
function race({ wetness = 0, flat = false }): Drives {
  let hits = 0;
  let wide = 0;
  let top = 0;
  for (const [x, z, toX, toZ] of DRIVES) {
    const { router } = city.jobs;
    const start = emptyLocation();
    given(router.locate(x, z, 80, start, 0, 0, false), 'there is a road');
    const p = router.net.sample(start.lane, Math.max(6, start.s), createLanePoint());
    const rig = new CollisionRig(rapier, { ground: { kind: 'city', x: p.x, z: p.z }, wetness });
    const car = rig.roll('interceptor', { x: p.x, y: p.y, z: p.z, yaw: Math.atan2(p.dx, p.dz) }, 0);
    const sim = car.sim as RaycastVehicle;
    sim.wheels[0].flat = flat;
    const driver = new PursuitDriver(sim, router, () => Infinity);
    const orders = { ...emptyOrders(), kind: 'goto' as const, x: toX, z: toZ, maxSpeed: 46 };
    let widest = 0;
    let steps = 0;
    rig.run(45, () => {
      const t = sim.body.translation();
      // Cars far from the camera are cleared away.
      rig.engine.gfx.camera.position.set(t.x, t.y + 3, t.z);
      if (steps++ % 30 === 0) rig.city?.around(t.x, t.z, 140);
      driver.drive(1 / 60, orders);
      if (steps > 60 && Number.isFinite(driver.off)) widest = Math.max(widest, driver.off);
      top = Math.max(top, sim.speed);
    });
    hits += rig.eventsOf('vehicle:impact').filter(({ data }) => data.ny < 0.6).length;
    wide += widest / DRIVES.length;
    rig.dispose();
  }
  return { hits, wide, top };
}

describe('P3-08: police cars at full speed plan for the bends with the grip there is', () => {
  // Before: 44 hits on a dry road. They looked 45 m ahead at any speed and left out bends wider than 75 m.
  it.each([
    ['dry', {}, 30],
    ['soaked', { wetness: 1 }, 22],
    ['with a flat tyre', { flat: true }, 15],
  ] as const)('%s', (_, how, fast) => {
    const { hits, wide, top } = race(how);
    expect(hits).toBeLessThanOrEqual(1);
    expect(wide).toBeLessThan(4);
    expect(top).toBeGreaterThan(fast);
  });
});
