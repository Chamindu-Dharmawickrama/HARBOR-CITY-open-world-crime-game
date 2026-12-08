import { beforeAll, describe, expect, it } from 'vitest';
import { LaneNetwork } from '../../ai/traffic/lane-network';
import { EventBus, type GameEvents } from '../../core/events';
import type { ActionDef, MissionDef, StepDef } from '../../missions/mission-def';
import { MissionRunner } from '../../missions/mission-runner';
import type { MissionPlace } from '../../missions/mission-world';
import { resolvePlaces, type ResolvedPlaces } from '../../missions/places';
import { ScriptWorld } from '../../missions/script-world';
import { validateMissions, validatePlaces, type MissionCatalog } from '../../missions/validate';
import { emptyLocation, LaneRouter } from '../../police/lane-router';
import { generateCity, type CityModel } from '../../world/gen/city-layout';
import { generateParkingSpots } from '../../world/gen/parking';
import { CITY } from '../city';
import { ENEMIES } from '../enemies';
import { ALL_VEHICLES } from '../vehicles';
import { WEAPONS } from '../weapons';
import { MISSION_PLACES, MISSIONS, STORY_CHARACTERS } from './catalog';

const SEED = 74613;
const DT = 1 / 60;

const catalog: MissionCatalog = {
  places: new Set(['spawn', ...MISSION_PLACES.map((p) => p.id)]),
  characters: new Set(STORY_CHARACTERS.map((c) => c.id)),
  vehicles: new Set(ALL_VEHICLES.map((v) => v.id)),
  enemies: new Set(ENEMIES.map((e) => e.id)),
  weapons: new Set(WEAPONS.map((w) => w.id)),
  missions: new Set(MISSIONS.map((m) => m.id)),
};

describe('mission content', () => {
  it('validates against the real catalogues', () => {
    expect(validatePlaces(MISSION_PLACES)).toEqual([]);
    expect(validateMissions(MISSIONS, catalog)).toEqual([]);
  });

  it('story order follows the requirements', () => {
    const passed = new Set<string>();
    for (const m of [...MISSIONS].sort((a, b) => a.order - b.order)) {
      for (const r of m.requires) expect(passed.has(r), `${m.id} requires ${r}`).toBe(true);
      passed.add(m.id);
    }
  });

  it('every person who appears has a look, every speaker a name', () => {
    const byId = new Map(STORY_CHARACTERS.map((c) => [c.id, c]));
    for (const m of MISSIONS) {
      for (const a of allActions(m)) {
        if (a.kind === 'spawn' && a.actor.kind === 'person')
          expect(byId.get(a.actor.character)?.look).toBeTruthy();
        if (a.kind === 'spawn' && a.actor.kind === 'vehicle' && a.actor.driver && a.actor.driver !== 'random')
          expect(byId.get(a.actor.driver)?.look).toBeTruthy();
      }
    }
  });
});

describe('mission places on the default city', () => {
  let model: CityModel;
  let resolved: ResolvedPlaces;
  let router: LaneRouter;

  beforeAll(() => {
    model = generateCity(CITY, SEED);
    const net = new LaneNetwork(model.layout);
    router = new LaneRouter(net);
    resolved = resolvePlaces(
      MISSION_PLACES,
      {
        layout: model.layout,
        net,
        parking: generateParkingSpots(model.layout, model.terrain),
        terrain: model.terrain,
      },
      [spawnPlace(model)],
    );
  });

  it('every place resolves close to where it was meant', () => {
    expect(resolved.errors).toEqual([]);
    for (const p of MISSION_PLACES) {
      expect(resolved.places.has(p.id), p.id).toBe(true);
      expect(resolved.snap.get(p.id), p.id).toBeLessThan(60);
    }
  });

  it('places with `from` keep their distance', () => {
    for (const p of MISSION_PLACES) {
      if (!p.from) continue;
      const a = resolved.places.get(p.id) as MissionPlace;
      const b = resolved.places.get(p.from.place) as MissionPlace;
      const d = Math.hypot(a.x - b.x, a.z - b.z);
      expect(d, p.id).toBeGreaterThanOrEqual(p.from.min);
      expect(d, p.id).toBeLessThanOrEqual(p.from.max);
    }
  });

  it('every AI drive leg has a lane route', () => {
    const loc = emptyLocation();
    const route: number[] = [];
    for (const m of MISSIONS) {
      for (const [actor, from, to] of driveLegs(m)) {
        const a = resolved.places.get(from) as MissionPlace;
        const b = resolved.places.get(to) as MissionPlace;
        expect(
          router.locate(a.x, a.z, 30, loc, Math.sin(a.yaw), Math.cos(a.yaw), false),
          `${actor} at ${from}`,
        ).toBe(true);
        const fromLane = loc.lane;
        expect(router.locate(b.x, b.z, 30, loc, 0, 0, false), `${actor} to ${to}`).toBe(true);
        expect(router.route(fromLane, loc.lane, route), `${m.id}: ${actor} ${from} → ${to}`).toBe(true);
      }
    }
  });

  it('each mission can be played through, and retried from every checkpoint', () => {
    for (const m of MISSIONS) {
      const first = playThrough(m, resolved.places, -1);
      expect(first.state, m.id).toBe('passed');
      expect(first.money, m.id).toBe(m.reward);
      m.steps.forEach((step, i) => {
        if (!step.checkpoint) return;
        const again = playThrough(m, resolved.places, i);
        expect(again.state, `${m.id} retried at ${step.id}`).toBe('passed');
        expect(again.retries, `${m.id} retried at ${step.id}`).toBe(1);
      });
    }
  });
});

/** The free-roam spawn: the well-linked sidewalk node nearest the Meridian waterfront point. */
function spawnPlace(model: CityModel): MissionPlace {
  let best = model.layout.sidewalks[0];
  let bestD = Infinity;
  for (const n of model.layout.sidewalks) {
    const d = (n.x - 560) ** 2 + (n.z - 430) ** 2;
    if (d < bestD && n.links.length >= 2) {
      bestD = d;
      best = n;
    }
  }
  return { id: 'spawn', name: 'the waterfront', x: best.x, y: best.y, z: best.z, yaw: Math.PI };
}

function allActions(m: MissionDef): ActionDef[] {
  const out: ActionDef[] = [];
  for (const s of m.steps) {
    out.push(...(s.start ?? []), ...(s.done ?? []));
    for (const t of s.triggers ?? []) out.push(...t.do);
    for (const a of s.checkpoint?.spawn ?? []) out.push({ kind: 'spawn', actor: a });
    out.push(...(s.checkpoint?.actions ?? []));
  }
  return out;
}

/** [vehicle, from place, to place] of every drive order, following each vehicle's last place. */
function driveLegs(m: MissionDef): [string, string, string][] {
  const at = new Map<string, string>();
  const legs: [string, string, string][] = [];
  const run = (list: readonly ActionDef[]): void => {
    for (const a of list) {
      if (a.kind === 'spawn') at.set(a.actor.id, a.actor.at);
      if (a.kind === 'drive') {
        legs.push([a.vehicle, at.get(a.vehicle) ?? '?', a.to]);
        at.set(a.vehicle, a.to);
      }
    }
  };
  for (const s of m.steps) {
    for (const a of s.checkpoint?.spawn ?? []) at.set(a.id, a.at);
    run(s.start ?? []);
    for (const t of s.triggers ?? []) run(t.do);
    run(s.done ?? []);
  }
  return legs;
}

/**
 * Plays a mission in a scripted world by doing what each objective asks. With `failAt` ≥ 0 the
 * mission is failed on reaching that step and retried from its checkpoint.
 */
function playThrough(
  def: MissionDef,
  places: ReadonlyMap<string, MissionPlace>,
  failAt: number,
): { state: string; money: number; retries: number } {
  const world = new ScriptWorld(places.values());
  const bus = new EventBus<GameEvents>();
  const runner = new MissionRunner(world, bus);
  const start = places.get(def.start) as MissionPlace;
  world.me.x = start.x;
  world.me.z = start.z;
  world.me.y = start.y;
  runner.start(def);
  let failed = false;
  for (let tick = 0; tick < 60 * 60 * 10 && runner.state === 'running'; tick++) {
    const step = runner.step as StepDef;
    if (!failed && runner.index === failAt) {
      failed = true;
      runner.fail('Scripted failure.');
      runner.retry();
      continue;
    }
    act(step, world);
    world.advance(DT);
    runner.tick(DT);
    bus.flush();
  }
  return { state: runner.state, money: world.money, retries: runner.retries };
}

/** Does what one objective asks, a little each tick. */
function act(step: StepDef, w: ScriptWorld): void {
  const me = w.me;
  switch (step.kind) {
    case 'goTo': {
      if (step.mode === 'vehicle' && !me.inVehicle) w.enterVehicle(null);
      if (step.mode === 'foot' && me.inVehicle) w.exitVehicle();
      w.movePlayerTo(step.place ?? step.actor ?? '');
      break;
    }
    case 'enter':
      if (me.vehicle !== step.vehicle) {
        w.exitVehicle();
        w.enterVehicle(step.vehicle);
      }
      break;
    case 'steal':
      w.enterVehicle(null);
      break;
    case 'exit':
      w.exitVehicle();
      break;
    case 'deliver':
      if (me.vehicle !== step.vehicle) {
        w.exitVehicle();
        w.enterVehicle(step.vehicle);
      }
      w.movePlayerTo(step.place);
      break;
    case 'kill':
      for (const t of step.targets)
        for (const id of w.members(t)) if (w.actor(id)?.present) w.setActor(id, { alive: false });
      break;
    case 'chase': {
      const s = w.actor(step.vehicle);
      if (!s?.present) break;
      w.movePlayer(s.x + 10, s.z);
      w.setActor(step.vehicle, { health: step.disableAt });
      break;
    }
    case 'escort': {
      const s = w.actor(step.vehicle);
      if (s?.present) w.movePlayer(s.x + 15, s.z, s.speed);
      break;
    }
    case 'follow': {
      const s = w.actor(step.target);
      if (s?.present) w.movePlayer(s.x + (step.minDistance + step.maxDistance) / 2, s.z);
      break;
    }
    case 'collect':
      for (const id of step.pickups) if (w.actor(id)?.present) w.setActor(id, { collected: true });
      break;
    case 'evade':
      w.heatLevel = 0;
      break;
    case 'talk':
    case 'wait':
    case 'survive':
      break;
  }
}
