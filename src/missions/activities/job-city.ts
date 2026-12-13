import type { Rng } from '../../core/rng';
import { emptyLocation, type LaneRouter } from '../../police/lane-router';
import type { DistrictId } from '../../world/gen/types';
import type { MissionDef, PlaceDef } from '../mission-def';
import type { MissionPlace } from '../mission-world';
import { resolvePlaces, type PlaceCity } from '../places';

/** What job generators read of the city: place resolution, routes, district names. */
export interface JobCity extends PlaceCity {
  readonly router: LaneRouter;
  readonly districtName: (id: DistrictId) => string;
}

/** A generated job: a mission def run on the mission runner, and the places it uses. */
export interface JobPlan {
  readonly def: MissionDef;
  readonly places: readonly MissionPlace[];
}

export interface Spot {
  readonly x: number;
  readonly z: number;
  readonly district: DistrictId;
}

const loc = emptyLocation();
const route: number[] = [];

/**
 * Driving distance from a to b along the lanes (a's heading picks its side of the road), or
 * Infinity when there is no route.
 */
export function driveDistance(city: JobCity, a: MissionPlace, b: MissionPlace): number {
  const { router, net } = city;
  if (!router.locate(a.x, a.z, 30, loc, Math.sin(a.yaw), Math.cos(a.yaw), false)) return Infinity;
  const from = loc.lane;
  const fromS = loc.s;
  if (!router.locate(b.x, b.z, 30, loc, 0, 0, false)) return Infinity;
  if (!router.route(from, loc.lane, route)) return Infinity;
  if (route.length === 1) return Math.abs(loc.s - fromS);
  let len = net.length[from] - fromS + loc.s;
  for (let i = 1; i < route.length - 1; i++) len += net.length[route[i]];
  return len;
}

/**
 * Rough driving distance between two points (nearest lane either way, no heading), or Infinity:
 * a cheap check before places are resolved (~0.4 ms against ~2.5 ms for two kerbside places).
 */
export function roughDrive(city: JobCity, ax: number, az: number, bx: number, bz: number): number {
  const { router, net } = city;
  if (!router.locate(ax, az, 30, loc, 0, 0, false)) return Infinity;
  const from = loc.lane;
  const fromS = loc.s;
  if (!router.locate(bx, bz, 30, loc, 0, 0, false)) return Infinity;
  if (!router.route(from, loc.lane, route)) return Infinity;
  if (route.length === 1) return Math.abs(loc.s - fromS);
  let len = net.length[from] - fromS + loc.s;
  for (let i = 1; i < route.length - 1; i++) len += net.length[route[i]];
  return len;
}

/**
 * A random sidewalk node `min`..`max` m from (x, z), on a through path, in a district (not on a
 * bridge). Deterministic for the Rng state.
 */
export function spotAround(
  city: JobCity,
  rng: Rng,
  x: number,
  z: number,
  min: number,
  max: number,
): Spot | null {
  const nodes = city.layout.sidewalks;
  const picks: number[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (n.links.length < 2) continue;
    const d = Math.hypot(n.x - x, n.z - z);
    if (d < min || d > max) continue;
    picks.push(i);
  }
  for (let tries = 0; tries < 12 && picks.length > 0; tries++) {
    const n = nodes[picks[rng.int(0, picks.length)]];
    const district = city.terrain.districtAt(n.x, n.z);
    if (district !== null) return { x: n.x, z: n.z, district };
  }
  return null;
}

/**
 * Resolves generated place definitions (in order) in the city; null if any of them cannot be
 * put anywhere.
 */
export function resolveJobPlaces(city: JobCity, defs: readonly PlaceDef[]): Map<string, MissionPlace> | null {
  const r = resolvePlaces(defs, city);
  return r.errors.length > 0 ? null : r.places;
}

/** A sidewalk spot and the kerb (or lane) beside it, named after the district. */
export function kerbside(id: string, spot: Spot, name: string): PlaceDef[] {
  return [
    { id: `${id}Walk`, name, district: spot.district, kind: 'sidewalk', near: { x: spot.x, z: spot.z } },
    {
      id: `${id}Stop`,
      name,
      district: spot.district,
      kind: 'curb',
      near: { x: spot.x, z: spot.z },
      from: { place: `${id}Walk`, min: 1, max: 30 },
    },
  ];
}
