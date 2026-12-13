import { beforeAll, describe, expect, it } from 'vitest';
import { LaneNetwork } from '../../ai/traffic/lane-network';
import { Rng } from '../../core/rng';
import { MAYHEM_SPOTS, RACE_TRACKS } from '../../content/activities';
import { CITY } from '../../content/city';
import { ENEMIES } from '../../content/enemies';
import { STORY_CHARACTERS } from '../../content/missions/catalog';
import { ALL_VEHICLES } from '../../content/vehicles';
import { WEAPONS } from '../../content/weapons';
import { emptyLocation, LaneRouter } from '../../police/lane-router';
import { generateCity, type CityModel } from '../../world/gen/city-layout';
import { pointInPolygon } from '../../world/gen/geometry2d';
import { generateParkingSpots } from '../../world/gen/parking';
import type { DistrictId } from '../../world/gen/types';
import type { MissionDef } from '../mission-def';
import type { MissionPlace } from '../mission-world';
import { resolvePlaces } from '../places';
import { playThrough } from '../script-play';
import { validateMissions, type MissionCatalog } from '../validate';
import { courierRound, dropsFor, legLimit, roundBonus } from './courier';
import type { JobCity, JobPlan } from './job-city';
import { MAYHEM, mayhemJob, mayhemMedal, mayhemOffsets } from './mayhem';
import { buildTrack, RACE, raceJob, racePrize, trackPlaces, type BuiltTrack } from './race';
import { fareFor, fareTip, rideLimit, streakBonus, TAXI, taxiFare } from './taxi';
import { callReward, vigilanteCall } from './vigilante';

const SEED = 74613;
const SPAWN = { x: 560, z: 430 };

let model: CityModel;
let city: JobCity;

beforeAll(() => {
  model = generateCity(CITY, SEED);
  const net = new LaneNetwork(model.layout);
  const names = new Map<DistrictId, string>(CITY.districts.map((d) => [d.id, d.name]));
  city = {
    layout: model.layout,
    net,
    parking: generateParkingSpots(model.layout, model.terrain),
    terrain: model.terrain,
    router: new LaneRouter(net),
    districtName: (id) => names.get(id) ?? id,
  };
});

function catalogFor(plan: JobPlan | { def: MissionDef; places: readonly MissionPlace[] }): MissionCatalog {
  return {
    places: new Set(plan.places.map((p) => p.id)),
    characters: new Set(STORY_CHARACTERS.map((c) => c.id)),
    vehicles: new Set(ALL_VEHICLES.map((v) => v.id)),
    enemies: new Set(ENEMIES.map((e) => e.id)),
    weapons: new Set(WEAPONS.map((w) => w.id)),
    missions: new Set([plan.def.id]),
  };
}

function placeMap(places: readonly MissionPlace[]): Map<string, MissionPlace> {
  return new Map(places.map((p) => [p.id, p]));
}

function insideBuilding(x: number, z: number): boolean {
  return model.layout.buildings.some((b) => b.tiers[0] && pointInPolygon({ x, z }, b.tiers[0].footprint));
}

/** World point of an actor offset (right, forward) from a place. */
function offsetPoint(p: MissionPlace, [right, forward]: readonly [number, number]): { x: number; z: number } {
  return {
    x: p.x + forward * Math.sin(p.yaw) - right * Math.cos(p.yaw),
    z: p.z + forward * Math.cos(p.yaw) + right * Math.sin(p.yaw),
  };
}

/** The lane route length between two places (driving), or Infinity. */
function routeLength(a: MissionPlace, b: MissionPlace): number {
  const loc = emptyLocation();
  const route: number[] = [];
  if (!city.router.locate(a.x, a.z, 30, loc, Math.sin(a.yaw), Math.cos(a.yaw), false)) return Infinity;
  const from = loc.lane;
  const fromS = loc.s;
  if (!city.router.locate(b.x, b.z, 30, loc, 0, 0, false)) return Infinity;
  if (!city.router.route(from, loc.lane, route)) return Infinity;
  let len = -fromS + loc.s;
  for (let i = 0; i < route.length - 1; i++) len += city.net.length[route[i]];
  return len;
}

describe('Fare Game', () => {
  it('pays by distance, tips by time left, rewards streaks', () => {
    expect(fareFor(1000)).toBe(TAXI.base + TAXI.perKm);
    expect(rideLimit(1000)).toBeGreaterThan(rideLimit(400));
    expect(fareTip(100, 60, 60)).toBe(100 * TAXI.tipMax);
    expect(fareTip(100, 60, 0)).toBe(0);
    expect(fareTip(100, 60, 30)).toBe(25);
    expect(streakBonus(4)).toBe(0);
    expect(streakBonus(5)).toBe(TAXI.streakBonus);
    expect(streakBonus(10)).toBe(TAXI.streakBonus);
  });

  it('generates fares around the player that validate and can be driven', () => {
    const rng = new Rng('taxi-test');
    let x = SPAWN.x;
    let z = SPAWN.z;
    for (let n = 1; n <= 8; n++) {
      const fare = taxiFare(city, rng, x, z, n);
      expect(fare, `fare ${n}`).not.toBeNull();
      if (!fare) return;
      expect(validateMissions([fare.def], catalogFor(fare))).toEqual([]);
      const places = placeMap(fare.places);
      const pick = places.get('fareStop') as MissionPlace;
      const drop = places.get('dropStop') as MissionPlace;
      const trip = Math.hypot(drop.x - pick.x, drop.z - pick.z);
      expect(Math.hypot(pick.x - x, pick.z - z)).toBeLessThan(TAXI.pickupMax + 160);
      expect(trip).toBeGreaterThan(TAXI.tripMin - 160);
      expect(routeLength(pick, drop), `fare ${n} route`).toBeLessThan(Infinity);
      // The time limit allows the real route at a city pace (~12 m/s).
      expect(fare.limit).toBeGreaterThan(routeLength(pick, drop) / 14);
      expect(routeLength(pick, drop)).toBeLessThanOrEqual(TAXI.maxDrive + 1);
      const r = playThrough(fare.def, places, -1, { x, z });
      expect(r.state, `fare ${n}`).toBe('passed');
      expect(r.money).toBe(fare.fare);
      expect(r.log).toContain('board fare');
      expect(r.log).toContain('alight fare');
      x = drop.x;
      z = drop.z;
    }
  });
});

describe('Rush Delivery', () => {
  it('rounds grow with the level and tighten', () => {
    expect(dropsFor(1)).toBe(3);
    expect(dropsFor(4)).toBe(6);
    expect(dropsFor(20)).toBe(8);
    expect(legLimit(500, 5)).toBeLessThan(legLimit(500, 1));
    expect(roundBonus(3)).toBeGreaterThan(roundBonus(1));
  });

  it('a round pays per parcel and a bonus at the end', () => {
    const rng = new Rng('courier-test');
    for (const level of [1, 3, 6]) {
      const plan = courierRound(city, rng, SPAWN.x, SPAWN.z, level);
      expect(plan, `level ${level}`).not.toBeNull();
      if (!plan) return;
      expect(validateMissions([plan.def], catalogFor(plan))).toEqual([]);
      expect(plan.def.steps.length).toBe(dropsFor(level));
      const r = playThrough(plan.def, placeMap(plan.places), -1, SPAWN);
      expect(r.state).toBe('passed');
      expect(r.bonuses).toBe(dropsFor(level) * 120);
      expect(r.money).toBe(r.bonuses + roundBonus(level));
    }
  });
});

describe('Night Watch', () => {
  it('suspects run somewhere far along the roads, and calls pay more each level', () => {
    const rng = new Rng('vigilante-test');
    expect(callReward(3)).toBeGreaterThan(callReward(1));
    for (const level of [1, 2, 4, 6]) {
      const plan = vigilanteCall(city, rng, SPAWN.x, SPAWN.z, level);
      expect(plan, `level ${level}`).not.toBeNull();
      if (!plan) return;
      expect(validateMissions([plan.def], catalogFor(plan))).toEqual([]);
      const places = placeMap(plan.places);
      const from = places.get('suspectAt') as MissionPlace;
      const to = places.get('suspectTo') as MissionPlace;
      expect(routeLength(from, to), `level ${level}`).toBeLessThan(Infinity);
      const r = playThrough(plan.def, places, -1, SPAWN);
      expect(r.state).toBe('passed');
      expect(r.money).toBe(callReward(level));
    }
  });
});

describe('street races', () => {
  let tracks: BuiltTrack[];
  beforeAll(() => {
    tracks = RACE_TRACKS.map((t) => buildTrack(t, city) as BuiltTrack);
  });

  it('every track is laid along the roads with evenly spaced checkpoints', () => {
    tracks.forEach((t, i) => {
      const def = RACE_TRACKS[i];
      expect(t, def.id).toBeTruthy();
      expect(t.length, def.id).toBeGreaterThan(1200);
      expect(t.length, def.id).toBeLessThan(4200);
      expect(t.checkpoints.length, def.id).toBeGreaterThanOrEqual(5);
      expect(t.grid.id).toBe(`${def.id}-grid`);
      expect(new Set(trackPlaces(t).map((p) => p.id)).size).toBe(t.checkpoints.length + 1);
      // From one checkpoint to the next is a short drive (no detour round the block).
      const stops = [t.grid, ...t.checkpoints];
      for (let k = 0; k + 1 < stops.length; k++) {
        const len = routeLength(stops[k], stops[k + 1]);
        expect(len, `${def.id} ${k}`).toBeLessThan(RACE.spacing * 1.8);
      }
      if (def.loop) {
        const last = t.checkpoints[t.checkpoints.length - 1];
        expect(Math.hypot(last.x - t.grid.x, last.z - t.grid.z), def.id).toBeLessThan(3);
      }
    });
  });

  it('racers line up on the road and the race plays through', () => {
    tracks.forEach((t) => {
      const def = raceJob(t);
      const plan = { def, places: trackPlaces(t) };
      expect(validateMissions([def], catalogFor(plan))).toEqual([]);
      const grid = def.steps[0];
      for (const a of grid.start ?? []) {
        if (a.kind !== 'spawn') continue;
        const p = offsetPoint(t.grid, a.actor.offset ?? [0, 0]);
        expect(insideBuilding(p.x, p.z), `${def.id} ${a.actor.id}`).toBe(false);
      }
      const r = playThrough(def, placeMap(plan.places), -1);
      expect(r.state, def.id).toBe('passed');
      expect(r.raceResult).toBeGreaterThanOrEqual(1);
    });
    expect(racePrize(1)).toBeGreaterThan(racePrize(2));
    expect(racePrize(4)).toBe(0);
  });
});

describe('Mayhem', () => {
  it('medals by time left', () => {
    expect(mayhemMedal(false, 50, 100)).toBe(0);
    expect(mayhemMedal(true, 10, 100)).toBe(1);
    expect(mayhemMedal(true, 30, 100)).toBe(2);
    expect(mayhemMedal(true, 60, 100)).toBe(3);
    expect(MAYHEM.prizes[3]).toBeGreaterThan(MAYHEM.prizes[1]);
  });

  it('every spot resolves; crews and cars stand clear of buildings; each plays through', () => {
    const resolved = resolvePlaces(
      MAYHEM_SPOTS.map((s) => ({
        id: `mayhem-${s.id}`,
        name: s.name,
        district: s.district,
        kind: s.kind === 'crew' ? ('sidewalk' as const) : ('lane' as const),
        near: s.near,
      })),
      city,
    );
    expect(resolved.errors).toEqual([]);
    for (const s of MAYHEM_SPOTS) {
      const place = resolved.places.get(`mayhem-${s.id}`) as MissionPlace;
      expect(resolved.snap.get(`mayhem-${s.id}`), s.id).toBeLessThan(80);
      for (const o of mayhemOffsets(s)) {
        const p = offsetPoint(place, o);
        expect(insideBuilding(p.x, p.z), `${s.id} ${o.join(',')}`).toBe(false);
      }
      const def = mayhemJob(s, place.id);
      const plan = { def, places: [place] };
      expect(validateMissions([def], catalogFor(plan))).toEqual([]);
      const r = playThrough(def, placeMap(plan.places), -1);
      expect(r.state, s.id).toBe('passed');
    }
  });
});
