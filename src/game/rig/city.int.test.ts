import { beforeAll, describe, expect, it } from 'vitest';
import type { TrafficManager } from '../../ai/traffic/traffic-manager';
import type { NpcCharacter } from '../../characters/npc/npc-character';
import { SHOT_GROUPS } from '../../combat/hitscan';
import { SHOT_HEIGHT } from '../../combat/player/player-combat';
import { EXPORT_CRANE } from '../../content/activities';
import { MISSION_PLACES } from '../../content/missions/catalog';
import { CITY } from '../../content/city';
import { SURFACES } from '../../content/surfaces';
import { given } from '../../core/testing/known-bug';
import type { MissionPlace } from '../../missions/mission-world';
import { resolvePlaces } from '../../missions/places';
import { PhysicsWorld, createRayHit } from '../../physics/physics-world';
import { loadRapier, type Rapier } from '../../physics/rapier';
import { centroid, distanceToPolygonEdge, insetPolygon, pointInPolygon } from '../../world/gen/geometry2d';
import type { BuildingSpec } from '../../world/gen/types';
import { GroundSurface, type PropSpec, type PropType } from '../../world/gen/types';
import { createChunkColliders } from '../../world/streaming/chunk-streamer';
import { buildingHulls } from '../../world/mesh/building-mesh';
import { SurfaceIndex } from '../../world/mesh/surface-index';
import { SEA_FLOOR } from '../../world/gen/islands';
import { GameRoad } from '../road-conditions';
import { PROP_PHYSICS } from '../../world/props/prop-library';
import type { RaycastVehicle } from '../../vehicles/sim/raycast-vehicle';
import type { VehicleInstance } from '../../vehicles/vehicle-manager';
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

  it('every flat roof carries at the drawn height', () => {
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

  it('the player stands on the drawn roof', () => {
    const { rig, roof } = onRoof();
    expect(Math.abs((rig.player?.motor.position.y ?? 0) - roofOf(roof))).toBeLessThan(0.02);
  });

  it('the parapet stops a player who walks to the edge', () => {
    const { rig, roof } = onRoof();
    rig.engine.virtualInput.keyDown('KeyW');
    let lowest = Infinity;
    rig.run(20, () => (lowest = Math.min(lowest, rig.player?.motor.position.y ?? 0)));
    expect(lowest).toBeGreaterThan(roofOf(roof) - 0.05);
  });

  const missionPlaces = (): Map<string, MissionPlace> => {
    const spawn = { id: 'spawn', name: 'the waterfront', x: 560, y: 2, z: 430, yaw: 0 };
    const { places, errors } = resolvePlaces(MISSION_PLACES, city.jobs, [spawn]);
    given(errors.length === 0, 'the places of the story are found');
    return places;
  };

  it.each(['sniperRoof', 'corvaneRoof', 'kraneRoof'])('so are the roofs of the story: %s', (id) => {
    const place = missionPlaces().get(id);
    given(place !== undefined, 'the story has this roof');
    const { x, y, z } = place;
    const rig = new CollisionRig(rapier, {
      ground: { kind: 'city', x, z, radius: 40 },
      player: { x, z, y },
    });
    rig.run(1.5);
    const player = rig.player;
    given(player?.motor.grounded === true, 'the player stands');
    expect(Math.abs(player.motor.position.y - y)).toBeLessThan(0.02);
    expect(Math.hypot(player.motor.position.x - x, player.motor.position.z - z)).toBeLessThan(0.02);
  });

  it('a shot through the scope from half a metre behind the parapet reaches the hotel steps', () => {
    const places = missionPlaces();
    const roof = places.get('sniperRoof');
    const steps = places.get('hotelSteps');
    given(roof !== undefined && steps !== undefined, 'the story has both places');
    const building = flatRoofs().find((b) => pointInPolygon(roof, b.tiers[b.tiers.length - 1].footprint));
    given(building !== undefined, 'the roof belongs to a building');
    // Parapet 0.35 m, half a metre of air, half a body.
    const standing = insetPolygon(building.tiers[building.tiers.length - 1].footprint, 1.15);
    given(standing !== null, 'there is room behind the parapet');
    const middle = { x: (roof.x + steps.x) / 2, z: (roof.z + steps.z) / 2 };
    const rig = new CollisionRig(rapier, { ground: { kind: 'city', ...middle, radius: 120 } });
    rig.run(0.1);
    const from = { x: roof.x, z: roof.z };
    const flat = Math.hypot(steps.x - from.x, steps.z - from.z);
    while (pointInPolygon(from, standing)) {
      from.x += ((steps.x - roof.x) / flat) * 0.05;
      from.z += ((steps.z - roof.z) / flat) * 0.05;
    }
    const y = roof.y + SHOT_HEIGHT.scope;
    const dx = steps.x - from.x;
    const dy = steps.y + 1.3 - y;
    const dz = steps.z - from.z;
    const length = Math.hypot(dx, dy, dz);
    const hit = createRayHit();
    rig.engine.physics.castRay(from.x, y, from.z, dx, dy, dz, length - 0.5, hit, SHOT_GROUPS);
    expect(hit.hit, `stopped after ${hit.distance.toFixed(1)} m of ${length.toFixed(1)}`).toBe(false);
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

    it(`a car is stopped by a ${type}`, () => {
      const rig = new CollisionRig(rapier, { props });
      const car = rig.roll('meridian', { x: 0, z: 5 }, 12);
      rig.run(2.5);
      expect(stateOf(car).position.z + noseOf('meridian')).toBeLessThan(at + 0.5);
    });

    it(`the player is stopped by a ${type}`, () => {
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

describe('what is solid leaves the ways free', () => {
  /** Distance on the ground from a point to the nearest solid part of a prop at the height of a person or car. */
  const gapTo = ({ type, x, y, z, rotY }: PropSpec, p: { x: number; y: number; z: number }): number => {
    const c = Math.cos(rotY);
    const s = Math.sin(rotY);
    const right = (p.x - x) * c - (p.z - z) * s;
    const ahead = (p.x - x) * s + (p.z - z) * c;
    let gap = Infinity;
    for (const { half, at } of PROP_PHYSICS[type].parts) {
      const low = y + at[1] - half[1] - p.y;
      if (low > 3 || low + 2 * half[1] < 0) continue;
      const gx = Math.max(0, Math.abs(right - at[0]) - half[0]);
      const gz = Math.max(0, Math.abs(ahead - at[2]) - half[2]);
      gap = Math.min(gap, Math.hypot(gx, gz));
    }
    return gap;
  };
  const big = (): PropSpec[] =>
    city.model.layout.props.filter((p) => ['crane', 'waterTank', 'acUnit', 'billboard'].includes(p.type));
  const nearest = (p: { x: number; y: number; z: number }, list: readonly PropSpec[]): number =>
    list.reduce((gap, prop) => Math.min(gap, gapTo(prop, p)), Infinity);

  // Junctions close to each other: the lights of one stood in the middle of the other.
  it('REG-K13: nothing stands in the way of the traffic', () => {
    for (const seed of [undefined, 1, 7]) {
      const { model, net } = testCity(seed);
      const at = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
      const furniture = new Map<string, PropSpec[]>();
      const cell = (x: number, z: number): string => `${Math.floor(x / 4)},${Math.floor(z / 4)}`;
      for (const p of model.layout.props)
        for (let a = -4; a <= 4; a += 4)
          for (let b = -4; b <= 4; b += 4) {
            const key = cell(p.x + a, p.z + b);
            furniture.set(key, [...(furniture.get(key) ?? []), p]);
          }
      const inTheWay = new Set<string>();
      for (const { id } of model.layout.lanes)
        for (let s = 0; s < net.length[id]; s += 0.5) {
          net.sample(id, s, at);
          for (const p of furniture.get(cell(at.x, at.z)) ?? [])
            if (gapTo(p, at) < 1.25) inTheWay.add(`${p.type} ${p.id}`);
        }
      expect([...inTheWay], `seed ${model.layout.seed}`).toEqual([]);
    }
  });

  it('no crane or roof equipment stands on a lane, a path, a parking spot or a place of the story', () => {
    const props = big();
    given(props.length > 1000, 'the city has them');
    const { net, model, jobs } = city;
    const at = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
    const cranes = props.filter((p) => p.type === 'crane');
    for (const { id } of model.layout.lanes)
      for (let s = 0; s < net.length[id]; s += 2) {
        net.sample(id, s, at);
        expect(nearest(at, cranes), `lane ${id}`).toBeGreaterThan(1.5);
      }
    for (const n of model.layout.sidewalks) expect(nearest(n, cranes), `path ${n.id}`).toBeGreaterThan(0.6);
    for (const p of jobs.parking) expect(nearest(p, cranes), 'a parking spot').toBeGreaterThan(1.5);
    const spawn = { id: 'spawn', name: 'the waterfront', x: 560, y: 2, z: 430, yaw: 0 };
    for (const p of resolvePlaces([...MISSION_PLACES, EXPORT_CRANE], jobs, [spawn]).places.values())
      expect(nearest(p, props), p.id).toBeGreaterThan(1);
  });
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
  const nose = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
  // The streets fill first: until then cars appear anywhere, also where somebody stands.
  rig.run(3);
  rig.runUntil(20, () => {
    entry = traffic.entries.find(({ car, mode }) => {
      const { lane, front } = car;
      if (mode !== 'physics' || car.v < 8 || net.connector[lane]) return false;
      const end = net.stopS[lane] >= 0 ? net.stopS[lane] : net.length[lane];
      const free = traffic.entries.every(
        (e) => e.car.lane !== lane || e.car.s <= car.s || e.car.s > front + 45,
      );
      net.sample(lane, front, nose);
      return end - front > 50 && free && Math.hypot(nose.x - at.x, nose.z - at.z) < 60;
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

describe('REG-V04: a car of the traffic gets a flat tyre', () => {
  it('while somebody shoots, the driver drives on; then they stop, and leave the car', () => {
    const { rig, traffic, entry } = carOnFreeRoad();
    entry.sim.wheels[1].flat = true;
    entry.fleeing = 4;
    const from = { ...entry.sim.body.translation() };
    rig.run(3);
    const t = entry.sim.body.translation();
    expect(Math.hypot(t.x - from.x, t.z - from.z), 'gets away').toBeGreaterThan(8);
    rig.run(9);
    expect(entry.sim.speed).toBeLessThan(0.5);
    expect(traffic.entries).not.toContain(entry);
    expect(entry.vehicle.occupant).toBeNull();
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
    // The crowd takes away whoever is far from the camera.
    rig.engine.gfx.camera.position.set(at.x, at.y + 1.7, at.z);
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

  it('an officer, a fighter, a story character, a driver who got out', () => {
    expect(gapInFrontOf((rig, at) => rig.person(at))).toBeGreaterThan(1);
  });
});

describe('REG-S01: the streets are full again soon after a respawn', () => {
  it('two seconds later there are nearly as many cars and people around as later on', () => {
    const { layout, graph, terrain } = city.model;
    const downtown = layout.junctions
      .filter((j) => j.signalized)
      .map((j) => graph.nodes[j.node])
      .filter((n) => terrain.districtAt(n.x, n.z) === 'meridian');
    const from = downtown[0];
    const away = (n: { x: number; z: number }): number => Math.hypot(n.x - from.x, n.z - from.z);
    const to = downtown.reduce((far, n) => (away(n) > away(far) ? n : far), from);
    given(away(to) > 500, 'the two places are far apart');
    const rig = new CollisionRig(rapier, {
      ground: { kind: 'city', x: from.x, z: from.z, radius: 230 },
      population: true,
      hour: 17,
    });
    rig.city?.around(to.x, to.z, 230);
    given(rig.population !== null, 'the streets are populated');
    const { traffic } = rig.population;
    const { npcs } = rig.vehicles.npcs;
    const { position } = rig.engine.gfx.camera;
    const near = ({ x, z }: { x: number; z: number }): boolean =>
      Math.hypot(x - position.x, z - position.z) < 120;
    const count = (): { cars: number; people: number } => ({
      cars: traffic.entries.filter((e) => near(e.sim.body.translation())).length,
      people: npcs.filter((p) => !p.seat && near(p.feet)).length,
    });
    position.set(from.x, terrain.heightAt(from.x, from.z) + 1.7, from.z);
    rig.run(12);
    position.set(to.x, terrain.heightAt(to.x, to.z) + 1.7, to.z);
    rig.run(2);
    const soon = count();
    rig.run(13);
    const later = count();
    given(later.cars >= 5 && later.people >= 15, 'the new place is a busy one');
    expect(soon.cars / later.cars).toBeGreaterThan(0.7);
    expect(soon.people / later.people).toBeGreaterThan(0.7);
  });
});

describe('REG-S09: a car one has left is still there when its street comes back', () => {
  const leaveCar = (jump: boolean, prepare: (car: VehicleInstance) => void): number => {
    const { layout, graph, terrain } = city.model;
    const { x, z } = graph.nodes[layout.junctions.filter((j) => j.signalized)[20].node];
    const rig = new CollisionRig(rapier, { ground: { kind: 'city', x, z, radius: 230 } });
    given(rig.city !== null, 'the rig stands in the city');
    const { position } = rig.engine.gfx.camera;
    const y = terrain.heightAt(x, z);
    position.set(x, y + 1.7, z);
    const car = rig.park('meridian', { x, y, z });
    car.persistent = true;
    prepare(car);
    rig.run(4);
    const before = stateOf(car).position;
    given(before.y > y - 1, 'the car stands on the street');
    const inward = Math.atan2(-x, -z);
    const FAR = 330;
    const from = jump ? FAR : 0;
    // Off at 40 m/s, or at once; the solid ground goes with the camera as in the game (Medium).
    for (let d = from; d <= FAR; d += 10) {
      position.set(x + Math.sin(inward) * d, y + 1.7, z + Math.cos(inward) * d);
      rig.city.leave(position.x, position.z, 268);
      rig.run(0.25);
    }
    rig.run(5);
    rig.city.around(x, z, 230);
    position.set(x, y + 1.7, z);
    rig.run(3);
    given(rig.vehicles.manager.vehicles.includes(car), 'the car was kept');
    const after = stateOf(car).position;
    return Math.hypot(after.x - before.x, after.y - before.y, after.z - before.z);
  };
  const running = (car: VehicleInstance): void => {
    car.sim.engineOn = true;
  };

  it('with the engine running, after a drive', () => {
    expect(leaveCar(false, running)).toBeLessThan(0.1);
  });

  it('with the engine running, after a respawn far away', () => {
    expect(leaveCar(true, running)).toBeLessThan(0.1);
  });

  it('on its roof', () => {
    const onRoof = (car: VehicleInstance): void => {
      const { x, y, z } = car.sim.body.translation();
      car.sim.body.setTranslation({ x, y: y + 1.8, z }, true);
      car.sim.body.setRotation({ x: 0, y: 0, z: 1, w: 0 }, true);
    };
    expect(leaveCar(false, onRoof)).toBeLessThan(0.1);
  });
});

describe('REG-S08: nobody runs a red light', () => {
  it('cars that have just appeared near a junction can stop at the line', () => {
    // A crossroads downtown where cars used to appear at 13 m/s, five metres before a red light.
    const { layout, graph, terrain } = city.model;
    const crossroads = layout.junctions.filter((j) => j.signalized && graph.nodes[j.node].edges.length >= 4);
    const { x, z } = graph.nodes[crossroads[Math.floor(crossroads.length / 6)].node];
    const rig = new CollisionRig(rapier, {
      ground: { kind: 'city', x, z, radius: 230 },
      population: true,
      hour: 17,
    });
    given(rig.population !== null, 'the streets have traffic');
    const { traffic } = rig.population;
    rig.engine.gfx.camera.position.set(x, terrain.heightAt(x, z) + 1.7, z);
    let hardest = 0;
    const age = new Map<number, number>();
    rig.run(25, () => {
      for (const { car } of traffic.entries) {
        const steps = (age.get(car.id) ?? 0) + 1;
        age.set(car.id, steps);
        if (steps < 60 && car.reason === 'light') hardest = Math.max(hardest, -car.accel);
      }
    });
    given(age.size > 10, 'cars appear');
    expect(traffic.sim.stats.redLightViolations).toBe(0);
    expect(hardest, 'braking of new cars for a light (m/s²)').toBeLessThan(5);
  });
});

describe('REG-W04: a road is a road', () => {
  it('the surface underfoot is asphalt on every lane, in the tunnel and on the bridges as well', () => {
    const { layout, graph, terrain } = city.model;
    const { net } = city;
    const surfaces = new SurfaceIndex(layout, graph);
    const at = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
    let points = 0;
    let wrong = 0;
    for (const lane of layout.lanes) {
      if (lane.isConnector) continue;
      for (let s = 2; s < net.length[lane.id]; s += 10) {
        net.sample(lane.id, s, at);
        points++;
        // The lookup the footsteps use (`setupAudio`).
        if (surfaces.underfoot(at.x, at.y, at.z, terrain) !== GroundSurface.asphalt) wrong++;
      }
    }
    given(points > 4000, 'the city has lanes');
    expect(wrong / points).toBe(0);
  });

  it('a sidewalk is a sidewalk, a park is grass, a roof is concrete, and the road above the tunnel is not the tunnel', () => {
    const { layout, graph, terrain } = city.model;
    const surfaces = new SurfaceIndex(layout, graph);
    const under = (p: { x: number; y: number; z: number }): number =>
      surfaces.underfoot(p.x, p.y, p.z, terrain);
    // (N-11: around 27 blocks people walk on the edge of the kerb, half sidewalk, half road.)
    const walks = layout.sidewalks.filter((n) =>
      layout.blocks.every((b) => distanceToPolygonEdge(n, b.curb) > 0.2),
    );
    given(walks.length > 6500, 'the city has sidewalks');
    const wrong = walks.filter((n) => under(n) !== GroundSurface.sidewalk);
    expect(wrong.length / walks.length).toBeLessThan(0.001);
    for (const block of layout.blocks.filter((b) => b.use === 'park')) {
      const { x, z } = centroid(block.inner);
      if (pointInPolygon({ x, z }, block.inner))
        expect(under({ x, y: terrain.heightAt(x, z), z })).toBe(GroundSurface.grass);
    }
    for (const b of layout.buildings.filter((q) => q.roof === 'flat' && q.style !== 'house'))
      expect(under({ ...b.center, y: b.baseY + b.tiers[b.tiers.length - 1].top })).toBe(
        GroundSurface.concrete,
      );
    // Straight above the lanes of the tunnel, on the ground: whatever lies there, seldom a road.
    const at = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
    let above = 0;
    let roads = 0;
    for (const lane of layout.lanes)
      for (let s = 0; s < city.net.length[lane.id]; s += 5) {
        city.net.sample(lane.id, s, at);
        if (!terrain.isLand(at.x, at.z) || terrain.heightAt(at.x, at.z) < at.y + 5) continue;
        above++;
        if (under({ x: at.x, y: terrain.heightAt(at.x, at.z), z: at.z }) === GroundSurface.asphalt) roads++;
      }
    given(above > 20, 'the tunnel runs under the city');
    expect(roads / above).toBeLessThan(0.8);
  });
});

describe('REG-V07: in the city every wheel knows its ground', () => {
  it('a car on a road stands on asphalt, in a park on grass; rain makes the road slippery', () => {
    const { layout, terrain } = city.model;
    const at = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
    const park = layout.blocks.find((b) => b.use === 'park' && pointInPolygon(centroid(b.inner), b.inner));
    const lane = city.net.spawnLanes.find((l) => city.net.length[l] > 60);
    given(park !== undefined && lane !== undefined, 'there is a park and a street');
    city.net.sample(lane, 30, at);
    const green = centroid(park.inner);
    const standOn = (x: number, z: number, wetness: number): VehicleInstance => {
      const rig = new CollisionRig(rapier, { ground: { kind: 'city', x, z, radius: 60 }, wetness });
      rig.engine.gfx.camera.position.set(x, terrain.heightAt(x, z) + 2, z);
      const v = rig.park('meridian', {
        x,
        y: terrain.heightAt(x, z) + 0.3,
        z,
        yaw: Math.atan2(at.dx, at.dz),
      });
      rig.run(1);
      return v;
    };
    const wheels = (v: VehicleInstance): RaycastVehicle['wheels'] => (v.sim as RaycastVehicle).wheels;
    const street = standOn(at.x, at.z, 0);
    expect(wheels(street).map((w) => w.surface)).toEqual(Array(4).fill(SURFACES.asphalt));
    expect((street.sim as RaycastVehicle).roadGrip).toBeCloseTo(1, 2);
    const lawn = standOn(green.x, green.z, 0);
    expect(wheels(lawn).map((w) => w.surface)).toEqual(Array(4).fill(SURFACES.grass));
    expect((lawn.sim as RaycastVehicle).roadGrip).toBeCloseTo(SURFACES.grass.dry, 2);
    const wet = standOn(at.x, at.z, 1);
    expect((wet.sim as RaycastVehicle).roadGrip).toBeCloseTo(SURFACES.asphalt.wet, 2);
  });

  it('a pier over the water is solid ground, the bed of the harbour below it is not', () => {
    const { layout, graph, terrain } = city.model;
    const surfaces = new SurfaceIndex(layout, graph);
    const road = new GameRoad(
      (x, y, z) => surfaces.underfoot(x, y, z, terrain),
      { wetness: 0 },
      new PhysicsWorld(rapier).contacts,
    );
    const { minX: x, minZ: z } = CITY.bounds;
    given(!terrain.isLand(x, z), 'open water');
    expect(road.under(x, 1.5, z, null)).toBe(SURFACES.concrete);
    expect(road.under(x, SEA_FLOOR, z, null)).toBe(SURFACES.seabed);
  });

  it('wheels on another vehicle stand on steel', () => {
    const rig = new CollisionRig(rapier, {});
    const bus = rig.park('linewalker', { x: 0, z: 0 });
    const car = rig.park('brisa', { x: 0, y: bus.def.height + 0.3, z: 0 });
    rig.run(1.5);
    const on = (car.sim as RaycastVehicle).wheels.filter((w) => w.grounded).map((w) => w.surface);
    given(on.length >= 2, 'the car stands on the bus');
    expect(new Set(on)).toEqual(new Set([SURFACES.steel]));
  });
});
