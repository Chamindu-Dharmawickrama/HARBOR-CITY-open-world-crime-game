import { beforeAll, describe, expect, it } from 'vitest';
import { LaneNetwork } from '../../ai/traffic/lane-network';
import type { ActionDef, MissionDef } from '../../missions/mission-def';
import type { MissionPlace } from '../../missions/mission-world';
import { resolvePlaces, type ResolvedPlaces } from '../../missions/places';
import { playThrough } from '../../missions/script-play';
import { actionLists, validateMissions, validatePlaces, type MissionCatalog } from '../../missions/validate';
import { emptyLocation, LaneRouter } from '../../police/lane-router';
import { generateCity, type CityModel } from '../../world/gen/city-layout';
import { pointInPolygon, type Polygon } from '../../world/gen/geometry2d';
import { generateParkingSpots } from '../../world/gen/parking';
import type { BuildingSpec } from '../../world/gen/types';
import { CITY } from '../city';
import { ENEMIES } from '../enemies';
import { ALL_VEHICLES } from '../vehicles';
import { WEAPONS } from '../weapons';
import { MISSION_PLACES, MISSIONS, STORY_CHARACTERS } from './catalog';

const SEED = 74613;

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

  it('every AI drive leg has a lane route (boats: open water through their waypoints)', () => {
    const loc = emptyLocation();
    const route: number[] = [];
    for (const m of MISSIONS) {
      for (const { actor, from, to, via, boat } of driveLegs(m)) {
        if (boat) {
          const stops = [from, ...via, to].map((id) => resolved.places.get(id) as MissionPlace);
          for (let i = 0; i + 1 < stops.length; i++)
            expect(
              waterClearance(model, stops[i], stops[i + 1]),
              `${m.id}: ${actor} leg ${i}`,
            ).toBeGreaterThanOrEqual(12);
          continue;
        }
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

  it('actors stand on open ground, or on top of their roof', () => {
    const kinds = new Map(MISSION_PLACES.map((p) => [p.id, p.kind]));
    for (const m of MISSIONS) {
      for (const a of allActions(m)) {
        if (a.kind !== 'spawn') continue;
        const place = resolved.places.get(a.actor.at) as MissionPlace;
        const kind = kinds.get(a.actor.at);
        if (kind === 'water' || kind === 'mooring') continue;
        const [right, forward] = a.actor.offset ?? [0, 0];
        const x = place.x + forward * Math.sin(place.yaw) - right * Math.cos(place.yaw);
        const z = place.z + forward * Math.cos(place.yaw) + right * Math.sin(place.yaw);
        const what = `${m.id}: ${a.actor.id} at ${a.actor.at}`;
        if (kind === 'roof') {
          const b = buildingUnder(model, place.x, place.z);
          expect(b, what).not.toBeNull();
          const top = (b as BuildingSpec).tiers[(b as BuildingSpec).tiers.length - 1];
          expect(Math.abs((b as BuildingSpec).baseY + top.top - place.y), what).toBeLessThan(0.5);
          expect(edgeDistance(top.footprint, x, z), what).toBeGreaterThan(1);
        } else expect(buildingUnder(model, x, z), what).toBeNull();
      }
    }
  });

  it('the sniper roof looks down on the hotel steps', () => {
    const roof = resolved.places.get('sniperRoof') as MissionPlace;
    const steps = resolved.places.get('hotelSteps') as MissionPlace;
    expect(lineOfSight(model, roof, steps)).toBe(true);
  });

  it('each mission can be played through, and retried from every checkpoint, whatever is chosen', () => {
    for (const m of MISSIONS) {
      const picks = m.steps.some((s) => s.kind === 'choice') ? ([0, 1] as const) : ([0] as const);
      for (const pick of picks) {
        const what = `${m.id} (option ${pick})`;
        const first = playThrough(m, resolved.places, -1, undefined, pick);
        expect(first.state, what).toBe('passed');
        expect(first.money, what).toBe(m.reward + first.bonuses);
        m.steps.forEach((step, i) => {
          if (!step.checkpoint) return;
          const again = playThrough(m, resolved.places, i, undefined, pick);
          expect(again.state, `${what} retried at ${step.id}`).toBe('passed');
          expect(again.retries, `${what} retried at ${step.id}`).toBe(1);
        });
      }
    }
  });

  it('Fresh Off the Ferry: both endings pay as promised and are talked about later', () => {
    const m = MISSIONS.find((q) => q.id === 'fresh-off-the-ferry') as MissionDef;
    const walk = playThrough(m, resolved.places, -1, undefined, 0);
    const trunk = playThrough(m, resolved.places, -1, undefined, 1);
    expect(walk.choices.get('verdict')).toBe('walk');
    expect(trunk.choices.get('verdict')).toBe('trunk');
    expect(trunk.bonuses - walk.bonuses).toBe(200);
    const said = (p: typeof walk, text: string): boolean => p.lines.some((l) => l.text.includes(text));
    expect(said(walk, 'He walked. He paid for it.')).toBe(true);
    expect(said(walk, 'why is the trunk still knocking')).toBe(false);
    expect(said(trunk, 'why is the trunk still knocking')).toBe(true);
    expect(said(trunk, 'He walked.')).toBe(false);
  });

  it('people and cars take their marks in cutscenes on open ground, clear of the buildings', () => {
    for (const m of MISSIONS) {
      for (const a of allActions(m)) {
        if (a.kind !== 'mark' && a.kind !== 'walk') continue;
        const place = resolved.places.get(a.kind === 'mark' ? a.at : a.to);
        if (!place) continue;
        const [right, forward] = a.offset ?? [0, 0];
        const x = place.x + forward * Math.sin(place.yaw) - right * Math.cos(place.yaw);
        const z = place.z + forward * Math.cos(place.yaw) + right * Math.sin(place.yaw);
        const what = `${m.id}: ${a.actor} at ${place.id}`;
        expect(buildingUnder(model, x, z), what).toBeNull();
        expect(model.terrain.isLand(x, z), what).toBe(true);
      }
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
    for (const list of actionLists(s)) out.push(...list);
    for (const a of s.checkpoint?.spawn ?? []) out.push({ kind: 'spawn', actor: a });
  }
  return out;
}

interface DriveLeg {
  readonly actor: string;
  readonly from: string;
  readonly to: string;
  readonly via: readonly string[];
  readonly boat: boolean;
}

const BOATS = new Set(ALL_VEHICLES.filter((v) => v.kind === 'boat').map((v) => v.id));

/** Every drive order, from the vehicle's last place, following each vehicle's last place. */
function driveLegs(m: MissionDef): DriveLeg[] {
  const at = new Map<string, string>();
  const boats = new Set<string>();
  const legs: DriveLeg[] = [];
  const spawned = (actor: ActionDef & { kind: 'spawn' }): void => {
    at.set(actor.actor.id, actor.actor.at);
    if (actor.actor.kind === 'vehicle' && BOATS.has(actor.actor.model)) boats.add(actor.actor.id);
  };
  const run = (list: readonly ActionDef[]): void => {
    for (const a of list) {
      if (a.kind === 'spawn') spawned(a);
      if (a.kind === 'drive') {
        const from = at.get(a.vehicle) ?? '?';
        legs.push({ actor: a.vehicle, from, to: a.to, via: a.via ?? [], boat: boats.has(a.vehicle) });
        at.set(a.vehicle, a.to);
      }
    }
  };
  for (const s of m.steps) {
    for (const a of s.checkpoint?.spawn ?? []) spawned({ kind: 'spawn', actor: a });
    run(s.start ?? []);
    for (const t of s.triggers ?? []) run(t.do);
    run(s.done ?? []);
  }
  return legs;
}

/** The building whose footprint holds (x, z), or null. */
function buildingUnder(model: CityModel, x: number, z: number): BuildingSpec | null {
  for (const b of model.layout.buildings) {
    const f = b.tiers[0]?.footprint;
    if (f && pointInPolygon({ x, z }, f)) return b;
  }
  return null;
}

/** Distance from (x, z) to the nearest edge of a polygon. */
function edgeDistance(poly: Polygon, x: number, z: number): number {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const ex = b.x - a.x;
    const ez = b.z - a.z;
    const t = Math.max(0, Math.min(1, ((x - a.x) * ex + (z - a.z) * ez) / (ex * ex + ez * ez)));
    best = Math.min(best, Math.hypot(a.x + ex * t - x, a.z + ez * t - z));
  }
  return best;
}

/** Smallest shore distance (m, capped at 40) along a straight boat leg. */
function waterClearance(model: CityModel, a: MissionPlace, b: MissionPlace): number {
  const t = model.terrain;
  const n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 4);
  let least = 40;
  for (let k = 0; k <= n; k++) {
    const x = a.x + ((b.x - a.x) * k) / n;
    const z = a.z + ((b.z - a.z) * k) / n;
    for (let r = 0; r < least; r += 2) {
      let land = false;
      for (let i = 0; i < 8 && !land; i++)
        land = t.isLand(x + Math.cos((i * Math.PI) / 4) * r, z + Math.sin((i * Math.PI) / 4) * r);
      if (land) least = r;
    }
  }
  return least;
}

/**
 * A rifle on the edge of a roof (eye 1.5 m above it, where the line toward the target leaves the
 * roof) sees a standing person at the target: no building tier rises above the line.
 */
function lineOfSight(model: CityModel, roof: MissionPlace, target: MissionPlace): boolean {
  const own = buildingUnder(model, roof.x, roof.z);
  if (!own) return false;
  const top = own.tiers[own.tiers.length - 1].footprint;
  const dx = target.x - roof.x;
  const dz = target.z - roof.z;
  const len = Math.hypot(dx, dz);
  let edge = 0;
  while (edge < len && pointInPolygon({ x: roof.x + (dx / len) * edge, z: roof.z + (dz / len) * edge }, top))
    edge += 0.25;
  const from = Math.max(0, edge - 0.6);
  const ey = roof.y + 1.5;
  const ty = target.y + 1.3;
  for (let d = from + 0.5; d < len - 1; d += 0.5) {
    const k = (d - from) / (len - from);
    const x = roof.x + (dx / len) * d;
    const z = roof.z + (dz / len) * d;
    const y = ey + (ty - ey) * k;
    for (const b of model.layout.buildings) {
      if (b === own) continue;
      for (const tier of b.tiers)
        if (b.baseY + tier.top > y && pointInPolygon({ x, z }, tier.footprint)) return false;
    }
  }
  return true;
}
