import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import type { NpcCharacter } from '../../characters/npc/npc-character';
import { given } from '../../core/testing/known-bug';
import { Group, interactionGroups } from '../../physics/collision-groups';
import { createRayHit } from '../../physics/physics-world';
import { loadRapier, type Rapier } from '../../physics/rapier';
import type { VehicleInstance } from '../../vehicles/vehicle-manager';
import { CollisionRig } from './collision-rig';
import { testCity } from './test-city';

let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

const SPEED = 50 / 3.6;
const COVER = interactionGroups(0xffff, Group.WORLD);

/** Somebody on foot or a parked car that came or went, as the camera saw it. */
interface Change {
  readonly what: 'person' | 'car';
  /** Some part of it was in the picture, and no wall and no hill in front of it. */
  readonly seen: boolean;
  readonly fades: boolean;
  readonly metres: number;
}

interface Drive {
  readonly came: Change[];
  readonly went: Change[];
  /** People and parked cars within 70 m ahead, on average. */
  readonly ahead: { people: number; cars: number };
}

/**
 * Goes along the streets of the city at 50 km/h, wherever they lead, with the camera behind an unseen car (or, for
 * somebody who looks back, in front of it).
 */
function drive(seed: number, seconds: number, back = false): Drive {
  const city = testCity(seed);
  const { net } = city;
  const point = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
  let lane = -1;
  for (const i of net.spawnLanes)
    if (net.district[i] === 'meridian' && (lane < 0 || net.length[i] > net.length[lane])) lane = i;
  given(lane >= 0, 'a street downtown');
  let s = 20;
  net.sample(lane, s, point);
  const rig = new CollisionRig(rapier, {
    ground: { kind: 'city', x: point.x, z: point.z, radius: 230 },
    seed,
    population: true,
    parking: city.jobs.parking,
    hour: 12,
  });
  const { camera } = rig.engine.gfx;
  const { physics } = rig.engine;
  const { npcs, manager } = rig.vehicles;

  const visited = new Set<number>();
  const looking = new THREE.Vector3();
  let yaw = Math.atan2(point.dx, point.dz);
  const move = (dt: number): void => {
    s += SPEED * dt;
    while (s > net.length[lane]) {
      s -= net.length[lane];
      visited.add(lane);
      // On where it has not been yet, straight ahead if it can.
      const [next] = [...net.next[lane]].sort(
        (a, b) =>
          Number(visited.has(a)) - Number(visited.has(b)) || Math.abs(net.turn[a]) - Math.abs(net.turn[b]),
      );
      given(next !== undefined, 'the road goes on');
      lane = next;
    }
    net.sample(lane, s, point);
    const turn = Math.atan2(point.dx, point.dz) - yaw;
    yaw += Math.atan2(Math.sin(turn), Math.cos(turn)) * Math.min(1, dt * 3);
    const way = back ? yaw + Math.PI : yaw;
    const fx = Math.sin(way);
    const fz = Math.cos(way);
    camera.position.set(point.x - fx * 5, point.y + 2.4, point.z - fz * 5);
    camera.lookAt(point.x + fx * 10, point.y + 1.2, point.z + fz * 10);
    camera.updateMatrixWorld();
    camera.getWorldDirection(looking);
  };

  const hit = createRayHit();
  /** Exactly the picture, and other points than the game itself looks at. */
  const isSeen = (x: number, y: number, z: number, high: number, wide: number): boolean => {
    const from = camera.position;
    const dx = x - from.x;
    const dz = z - from.z;
    const d = Math.hypot(dx, dz);
    const half = Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect);
    if ((dx * looking.x + dz * looking.z) / d < Math.cos(half + Math.atan(wide / d))) return false;
    for (const up of [0.3, 0.6, 1])
      for (const side of [-1, 0, 1]) {
        const tx = dx + (dz / d) * side * wide;
        const ty = y + up * high - from.y;
        const tz = dz - (dx / d) * side * wide;
        const far = Math.hypot(tx, ty, tz);
        if (!physics.castRay(from.x, from.y, from.z, tx / far, ty / far, tz / far, far - 0.3, hit, COVER))
          return true;
      }
    return false;
  };
  const person = (npc: NpcCharacter): Change => {
    const { x, y, z } = npc.feet;
    const metres = Math.hypot(x - camera.position.x, z - camera.position.z);
    return { what: 'person', seen: isSeen(x, y, z, 1.75, 0.25), fades: npc.view.fading, metres };
  };
  const car = (v: VehicleInstance): Change => {
    const { x, y, z } = v.sim.body.translation();
    const metres = Math.hypot(x - camera.position.x, z - camera.position.z);
    return { what: 'car', seen: isSeen(x, y - 0.5, z, 1.4, 1.6), fades: v.view.fading, metres };
  };

  const came: Change[] = [];
  const went: Change[] = [];
  const newPeople: NpcCharacter[] = [];
  const newCars: VehicleInstance[] = [];
  let recording = false;
  npcs.listeners.spawned.push((npc) => newPeople.push(npc));
  manager.listeners.spawned.push((v) => newCars.push(v));
  npcs.listeners.removed.push((npc) => {
    if (recording && !npc.seat) went.push(person(npc));
  });
  manager.listeners.removed.push((v) => {
    if (recording && v.owner === 'parked') went.push(car(v));
  });

  move(0);
  rig.run(10);
  recording = true;
  newPeople.length = newCars.length = 0;
  let looks = 0;
  const ahead = { people: 0, cars: 0 };
  const isAhead = ({ x, z }: { x: number; z: number }): boolean => {
    const dx = x - camera.position.x;
    const dz = z - camera.position.z;
    const d = Math.hypot(dx, dz);
    return d < 70 && dx * looking.x + dz * looking.z > 0.6 * d;
  };
  rig.run(seconds, () => {
    // Where they are at the end of the step in which they came; whoever sits in a car comes with it.
    for (const npc of newPeople) if (!npc.seat) came.push(person(npc));
    for (const v of newCars) if (v.owner === 'parked') came.push(car(v));
    newPeople.length = newCars.length = 0;
    if (rig.step % 30 === 0) {
      rig.city?.around(point.x, point.z, 230);
      rig.city?.leave(point.x, point.z, 268);
      looks++;
      ahead.people += npcs.npcs.filter((n) => !n.seat && isAhead(n.feet)).length;
      ahead.cars += manager.vehicles.filter(
        (v) => v.owner === 'parked' && isAhead(v.sim.body.translation()),
      ).length;
    }
    move(1 / 60);
  });
  rig.dispose();
  ahead.people /= looks;
  ahead.cars /= looks;
  return { came, went, ahead };
}

const inPlainView = ({ seen, fades }: Change): boolean => seen && !fades;

describe('REG-N09: nobody appears or vanishes before the eyes of the player', () => {
  for (const seed of [74613, 1, 2]) {
    it(`60 s of driving at 50 km/h, seed ${seed}`, () => {
      const { came, went, ahead } = drive(seed, 60);
      given(came.length > 100 && went.length > 100, 'people and cars come and go');
      expect(came.filter(inPlainView).length / came.length).toBeLessThan(0.01);
      expect(went.filter(({ seen }) => seen)).toEqual([]);
      // Some may fade in, but far away and not many.
      const fading = came.filter(({ seen, fades }) => seen && fades);
      expect(fading.filter(({ metres }) => metres < 70)).toEqual([]);
      expect(fading.length / came.length).toBeLessThan(0.05);
      // The streets are not empty for it.
      expect(ahead.people).toBeGreaterThan(5);
    }, 90_000);
  }

  it('looking back while driving away: whoever stays behind stays in the picture', () => {
    const { came, went } = drive(74613, 30, true);
    given(went.length > 20, 'people are left behind');
    expect(went.filter(({ seen }) => seen)).toEqual([]);
    expect(came.filter(inPlainView)).toEqual([]);
  }, 90_000);
});
