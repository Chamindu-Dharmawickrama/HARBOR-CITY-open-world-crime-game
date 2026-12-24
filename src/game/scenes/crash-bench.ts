import { createLanePoint, type LaneNetwork } from '../../ai/traffic/lane-network';
import type { NpcCharacter } from '../../characters/npc/npc-character';
import { randomAppearance } from '../../characters/rig/appearance';
import { ALL_VEHICLES } from '../../content/vehicles';
import { headingOf } from '../../core/attitude';
import type { RenderSystem } from '../../ecs/scheduler';
import { GROUPS_STATIC_WORLD } from '../../physics/collision-groups';
import { createRayHit } from '../../physics/physics-world';
import type { VehicleInstance } from '../../vehicles/vehicle-manager';
import { RaycastVehicle } from '../../vehicles/sim/raycast-vehicle';
import type { Engine } from '../engine';
import type { VehicleWorld } from './vehicle-setup';

const CRASH_BENCH = {
  /** One pile-up, from the cut to a new street to the next cut (s). */
  round: 10,
  /** The cars and people of a round are set up one per frame, then everything starts at this time (s). */
  launchAt: 2.5,
  /** Five from each side, in a line (m from the middle of the street, m between them). */
  perSide: 5,
  first: 9,
  gap: 8.5,
  /** Each car's speed (m/s): 58 km/h, so the first two meet at 115. */
  speed: 16,
  /** These cars of each side veer off toward the kerb (rad), into lamps, bins and people. */
  veering: [2, 4] as readonly number[],
  veer: 0.17,
  people: 8,
  /** Streets: straight, at least this long, this close to the player (their ground stays loaded). */
  minLength: 60,
  radius: 210,
  apart: 40,
  sites: 8,
} as const;

const MODELS = ['meridian', 'brisa', 'courier', 'brakker'];

/** Middle of a street, its direction and its height. */
interface Site {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly dx: number;
  readonly dz: number;
}

/** Straight stretches of road around a point, nearest first, each on another street. */
function crashSites(net: LaneNetwork, x: number, z: number): Site[] {
  const from = createLanePoint();
  const to = createLanePoint();
  const found: { site: Site; d: number }[] = [];
  for (let id = 0; id < net.count; id++) {
    const length = net.length[id];
    if (net.connector[id] || length < CRASH_BENCH.minLength) continue;
    net.sample(id, 0, from);
    net.sample(id, length, to);
    if (from.dx * to.dx + from.dz * to.dz < 0.9995) continue;
    const site: Site = { ...net.sample(id, length / 2, createLanePoint()) };
    const d = Math.hypot(site.x - x, site.z - z);
    if (d < CRASH_BENCH.radius) found.push({ site, d });
  }
  found.sort((a, b) => a.d - b.d);
  const sites: Site[] = [];
  for (const { site } of found)
    if (sites.every((s) => Math.hypot(s.x - site.x, s.z - site.z) > CRASH_BENCH.apart)) sites.push(site);
  return sites.slice(0, CRASH_BENCH.sites);
}

/**
 * Benchmark driver for the `crash` scenario: every ten seconds two columns of five cars run into each
 * other on another downtown street. Some leave the road into its lamps and bins and into eight people
 * on the sidewalk. The crowd walks as usual; other traffic is off, so that each run crashes alike.
 */
export function createCrashBench(engine: Engine, vw: VehicleWorld, net: LaneNetwork): RenderSystem {
  const { commands, physics, flyCamera, gfx } = engine;
  const rng = engine.rngs.get('crash-bench');
  const hit = createRayHit();
  const cars: VehicleInstance[] = [];
  const people: NpcCharacter[] = [];
  let sites: Site[] = [];
  let time = 0;
  let round = -1;
  let launched = false;
  let cleared = true;

  /** Height of the ground `along` the street and `side` metres to the right of the lane. */
  function groundAt(site: Site, along: number, side: number): { x: number; y: number; z: number } {
    const x = site.x + site.dx * along - site.dz * side;
    const z = site.z + site.dz * along + site.dx * side;
    const found = physics.castRay(x, site.y + 4, z, 0, -1, 0, 12, hit, GROUPS_STATIC_WORLD);
    return { x, y: found ? hit.y : site.y, z };
  }

  function addCar(site: Site, i: number): void {
    const side = i % 2 === 0 ? 1 : -1;
    const row = Math.floor(i / 2);
    const at = groundAt(site, -side * (CRASH_BENCH.first + row * CRASH_BENCH.gap), 0);
    // To the kerb on the right of the lane: a right turn for one column, a left turn for the other.
    const veer = CRASH_BENCH.veering.includes(row) ? -side * CRASH_BENCH.veer : 0;
    const yaw = Math.atan2(site.dx * side, site.dz * side) + veer;
    const def = ALL_VEHICLES.find((d) => d.id === MODELS[(row + (i % 2)) % MODELS.length]);
    if (!def) throw new Error('The crash bench names an unknown vehicle');
    const v = vw.manager.spawn(def, at.x, at.y + 0.1, at.z, yaw, {
      colour: def.colours[i % def.colours.length],
      engineOn: true,
    });
    v.persistent = true;
    cars.push(v);
  }

  function addPerson(site: Site, i: number): void {
    const at = groundAt(site, (i - (CRASH_BENCH.people - 1) / 2) * 3.5, 4.6);
    const npc = vw.npcs.spawn(randomAppearance(rng), at.x, at.y + 0.05, at.z);
    npc.pinned = true;
    npc.handTo('script');
    people.push(npc);
  }

  function launch(): void {
    for (const v of cars) {
      v.spawnGrace = 0;
      v.aiDriven = true;
      v.driver = 'npc';
      const { body, controls } = v.sim;
      const yaw = headingOf(body.rotation());
      const { speed } = CRASH_BENCH;
      body.setLinvel({ x: Math.sin(yaw) * speed, y: 0, z: Math.cos(yaw) * speed }, true);
      if (v.sim instanceof RaycastVehicle)
        for (const wheel of v.sim.wheels) wheel.omega = speed / v.def.wheelRadius;
      controls.brake = 0;
      controls.handbrake = false;
    }
  }

  /** Removes one car or person of the last round per frame; false when none is left. */
  function clearOne(): boolean {
    const v = cars.pop();
    if (v) vw.manager.remove(v);
    const npc = people.pop();
    if (npc) vw.npcs.remove(npc, 'cleared');
    return v !== undefined || npc !== undefined;
  }

  return {
    name: 'benchCrash',
    phase: 'ui',
    renderUpdate: (ctx) => {
      time += ctx.frameSeconds;
      if (sites.length === 0) {
        if (time < 0.5) return;
        commands.execute('god on');
        commands.execute('time 12:30 0');
        commands.execute('police off');
        commands.execute('traffic off');
        commands.execute('traffic clear');
        commands.execute('fly on');
        sites = crashSites(net, gfx.camera.position.x, gfx.camera.position.z);
        if (sites.length === 0) throw new Error('No straight street for the crash bench');
        time = 0;
      }
      const now = Math.floor(time / CRASH_BENCH.round);
      const site = sites[now % sites.length];
      if (now !== round) {
        round = now;
        launched = false;
        // Above the lane, 20 m back, looking down at the middle.
        flyCamera.setPose(site.x - site.dx * 20, site.y + 8, site.z - site.dz * 20, 0, 0);
        flyCamera.lookAt(site.x, site.y, site.z);
        cleared = false;
      }
      if (launched) return;
      if (!cleared) cleared = !clearOne();
      else if (cars.length < CRASH_BENCH.perSide * 2) addCar(site, cars.length);
      else if (people.length < CRASH_BENCH.people) addPerson(site, people.length);
      else if (time - now * CRASH_BENCH.round >= CRASH_BENCH.launchAt) {
        launched = true;
        launch();
      }
    },
  };
}
