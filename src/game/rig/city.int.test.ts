import { beforeAll, describe, expect, it } from 'vitest';
import type { TrafficManager } from '../../ai/traffic/traffic-manager';
import type { NpcCharacter } from '../../characters/npc/npc-character';
import { given, knownBug } from '../../core/testing/known-bug';
import { PhysicsWorld, createRayHit } from '../../physics/physics-world';
import { loadRapier, type Rapier } from '../../physics/rapier';
import type { BuildingSpec } from '../../world/gen/types';
import { GroundSurface, type PropType } from '../../world/gen/types';
import { createChunkColliders } from '../../world/streaming/chunk-streamer';
import { buildingHulls } from '../../world/mesh/building-mesh';
import { SurfaceIndex } from '../../world/mesh/surface-index';
import { CollisionRig } from './collision-rig';
import { noseOf, stateOf } from './scenarios';
import { testCity, type TestCity } from './test-city';

let rapier: Rapier;
let city: TestCity;
beforeAll(async () => {
  rapier = await loadRapier();
  city = testCity();
});

describe('REG-K08: flat roofs are where they are drawn', () => {
  const roofOf = (b: BuildingSpec): number => b.baseY + b.tiers[b.tiers.length - 1].top;
  const flatRoofs = (): BuildingSpec[] =>
    city.model.layout.buildings.filter((b) => b.roof === 'flat' && b.style !== 'house');

  knownBug('every flat roof carries at the drawn height', () => {
    const roofs = flatRoofs();
    given(roofs.length > 500, 'the city has flat roofs');
    const hit = createRayHit();
    let worst = 0;
    for (const b of roofs) {
      const physics = new PhysicsWorld(rapier);
      createChunkColliders(physics, {
        groundVertices: new Float32Array(),
        groundIndices: new Uint32Array(),
        hulls: buildingHulls(b),
      });
      physics.world.step();
      given(physics.castRay(b.center.x, 500, b.center.z, 0, -1, 0, 600, hit), 'there is a roof');
      worst = Math.max(worst, Math.abs(hit.y - roofOf(b)));
      physics.dispose();
    }
    expect(worst).toBeLessThan(0.02);
  });

  /** The player in the middle of a large roof downtown, facing the nearest edge. */
  const onRoof = (): { rig: CollisionRig; roof: BuildingSpec } => {
    const roof = flatRoofs()
      .filter((b) => b.district === 'meridian')
      .sort((a, b) => a.tiers.length - b.tiers.length || roofOf(a) - roofOf(b))[0];
    const { x, z } = roof.center;
    const rig = new CollisionRig(rapier, {
      ground: { kind: 'city', x, z, radius: 40 },
      player: { x, z, y: roofOf(roof) },
    });
    rig.run(1.5);
    given(rig.player?.motor.grounded === true, 'the player stands on the roof');
    return { rig, roof };
  };

  knownBug('the player stands on the drawn roof', () => {
    const { rig, roof } = onRoof();
    expect(Math.abs((rig.player?.motor.position.y ?? 0) - roofOf(roof))).toBeLessThan(0.02);
  });

  knownBug('the parapet stops a player who walks to the edge', () => {
    const { rig, roof } = onRoof();
    rig.engine.virtualInput.keyDown('KeyW');
    let lowest = Infinity;
    rig.run(20, () => (lowest = Math.min(lowest, rig.player?.motor.position.y ?? 0)));
    expect(lowest).toBeGreaterThan(roofOf(roof) - 0.05);
  });
});

describe('REG-K10: large things are solid', () => {
  /** A solid part of each: its place beside the middle of the prop. */
  const PARTS: readonly { type: PropType; part: readonly [number, number] }[] = [
    { type: 'crane', part: [-9, -5] },
    { type: 'waterTank', part: [1.1, -1.1] },
    { type: 'acUnit', part: [0, 0] },
    { type: 'billboard', part: [4, -0.4] },
  ];
  for (const { type, part } of PARTS) {
    const at = 20;
    const props = [{ type, x: -part[0], z: at - part[1] }];

    knownBug(`a car is stopped by a ${type}`, () => {
      const rig = new CollisionRig(rapier, { props });
      const car = rig.roll('meridian', { x: 0, z: 5 }, 12);
      rig.run(2.5);
      expect(stateOf(car).position.z + noseOf('meridian')).toBeLessThan(at + 0.5);
    });

    knownBug(`the player is stopped by a ${type}`, () => {
      const rig = new CollisionRig(rapier, { props, player: { x: 0, z: at - 3 } });
      rig.run(1);
      const { player } = rig;
      given(player !== null, 'there is a player');
      rig.engine.virtualInput.keyDown('KeyW');
      let furthest = -Infinity;
      rig.run(2, () => (furthest = Math.max(furthest, player.motor.position.z)));
      given(furthest > at - 2, 'the player walks');
      expect(furthest).toBeLessThan(at + 0.2);
    });
  }
});

/** The middle of a long street with a sidewalk, and a car of the traffic with nothing ahead of it. */
function carOnFreeRoad(): {
  rig: CollisionRig;
  traffic: TrafficManager;
  entry: TrafficManager['entries'][number];
} {
  const { net } = city;
  const at = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
  const { lanes, sidewalks } = city.model.layout;
  const street = lanes.find(({ id, isConnector }) => {
    if (isConnector || net.length[id] < 120 || net.length[id] > 200) return false;
    net.sample(id, net.length[id] / 2, at);
    return sidewalks.some((n) => Math.hypot(n.x - at.x, n.z - at.z) < 15);
  });
  given(street !== undefined, 'there is a long street');
  const rig = new CollisionRig(rapier, {
    ground: { kind: 'city', x: at.x, z: at.z, radius: 130 },
    population: true,
    hour: 17,
  });
  given(rig.population !== null, 'the streets have traffic');
  const { traffic } = rig.population;
  rig.engine.gfx.camera.position.set(at.x, at.y + 1.7, at.z);
  let entry: TrafficManager['entries'][number] | undefined;
  rig.runUntil(20, () => {
    entry = traffic.entries.find(({ car, mode }) => {
      const { lane, front } = car;
      if (mode !== 'physics' || car.v < 8 || net.connector[lane]) return false;
      const end = net.stopS[lane] >= 0 ? net.stopS[lane] : net.length[lane];
      const free = traffic.entries.every(
        (e) => e.car.lane !== lane || e.car.s <= car.s || e.car.s > front + 45,
      );
      return end - front > 50 && free;
    });
    return entry !== undefined;
  });
  given(entry !== undefined, 'a car drives along a free road');
  return { rig, traffic, entry };
}

describe('REG-V01: a car of the traffic loses a wheel', () => {
  it('its driver stops, gets out and leaves it', () => {
    const { rig, traffic, entry } = carOnFreeRoad();
    const { vehicle, sim } = entry;
    const driver = vehicle.occupant;
    given(driver !== null, 'somebody drives it');
    sim.wheels[0].detached = true;
    rig.run(8);
    expect(sim.speed).toBeLessThan(0.1);
    expect(traffic.entries).not.toContain(entry);
    expect(vehicle.driver).toBe('none');
    expect(driver.alive).toBe(true);
    expect(driver.seat).toBeNull();
  });
});

describe('REG-N06: traffic stops for everybody on foot', () => {
  /** Someone stands in the lane 32 m ahead of a car. Returns the smallest distance the car keeps. */
  const gapInFrontOf = (
    enter: (rig: CollisionRig, at: { x: number; y: number; z: number }) => NpcCharacter,
  ): number => {
    const { rig, entry } = carOnFreeRoad();
    const { car, vehicle } = entry;
    const at = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
    city.net.sample(car.lane, car.front + 32, at);
    const npc = enter(rig, at);
    const nose = noseOf(vehicle.def.id);
    let gap = Infinity;
    rig.run(6, () => {
      const t = vehicle.sim.body.translation();
      const p = npc.motor.position;
      gap = Math.min(gap, (p.x - t.x) * at.dx + (p.z - t.z) * at.dz - nose);
    });
    given(gap < 20, 'the car comes near');
    return gap;
  };

  it('a pedestrian', () => {
    expect(gapInFrontOf((rig, at) => rig.pedestrian(at))).toBeGreaterThan(1);
  });

  knownBug('an officer, a fighter, a story character, a driver who got out', () => {
    expect(gapInFrontOf((rig, at) => rig.person(at))).toBeGreaterThan(1);
  });
});

describe('REG-W04: a road is a road', () => {
  knownBug('the surface underfoot is asphalt or a bridge deck on every lane', () => {
    const { layout, graph, terrain } = city.model;
    const { net } = city;
    const surfaces = new SurfaceIndex(layout, graph);
    const at = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
    const ROAD: readonly number[] = [GroundSurface.asphalt, GroundSurface.steel, GroundSurface.tunnel];
    let points = 0;
    let wrong = 0;
    for (const lane of layout.lanes) {
      if (lane.isConnector) continue;
      for (let s = 2; s < net.length[lane.id]; s += 10) {
        net.sample(lane.id, s, at);
        const district = terrain.districtAt(at.x, at.z);
        points++;
        // The lookup the footsteps use (`setupAudio`).
        if (!district || !ROAD.includes(surfaces.sample(at.x, at.z, district).surface)) wrong++;
      }
    }
    given(points > 4000, 'the city has lanes');
    expect(wrong / points).toBe(0);
  });
});
