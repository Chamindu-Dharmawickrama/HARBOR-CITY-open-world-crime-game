import { createLanePoint, type LaneNetwork, type LaneProjection } from '../ai/traffic/lane-network';
import {
  centroid,
  insetPolygon,
  minAreaRect,
  pointInPolygon,
  segmentIntersection,
  type Vec2,
} from '../world/gen/geometry2d';
import type { ParkingSpot } from '../world/gen/parking';
import type { CityLayout, DistrictId } from '../world/gen/types';
import type { PlaceDef } from './mission-def';
import type { MissionPlace } from './mission-world';

/** What place resolution reads of the generated city. */
export interface PlaceCity {
  readonly layout: CityLayout;
  readonly net: LaneNetwork;
  readonly parking: readonly ParkingSpot[];
  readonly terrain: {
    districtAt(x: number, z: number): DistrictId | null;
    heightAt(x: number, z: number): number;
    isLand(x: number, z: number): boolean;
    readonly waterLevel: number;
  };
}

export interface ResolvedPlaces {
  readonly places: Map<string, MissionPlace>;
  /** How far each place moved from its `near` point (m). */
  readonly snap: Map<string, number>;
  readonly errors: string[];
}

export const PLACES = {
  /** A place must snap within this distance of its `near` point (m). */
  maxSnap: 150,
  /** Lane places keep this far from both lane ends (junctions) (m). */
  laneMargin: 8,
  /** Spacing of candidate points along a lane (m). */
  laneStep: 4,
  /** Sidewalk nodes need this many links (a through path, not a stub). */
  sidewalkLinks: 2,
  /** Roofs: the place keeps this far inside the roof edge (m); default building height range. */
  roofInset: 3,
  roofHeight: [8, 400] as readonly [number, number],
  /** Air units, tanks and billboards on a roof stay this far from the place on it (m). */
  roofClear: 1.8,
  /** Water: grid step of the search (m) and the default shore clearance (m). */
  waterStep: 6,
  waterClearance: 25,
} as const;

interface Candidate {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

/**
 * Resolves place definitions in the generated city, in order (a `from` constraint names an
 * earlier place or a given one such as 'spawn'): each snaps to the qualifying spot of its kind
 * nearest its `near` point, in its district. Deterministic for a seed. Places that cannot be put
 * anywhere are reported in `errors` (the content test keeps that list empty).
 */
export function resolvePlaces(
  defs: readonly PlaceDef[],
  city: PlaceCity,
  given: readonly MissionPlace[] = [],
): ResolvedPlaces {
  const places = new Map<string, MissionPlace>();
  const snap = new Map<string, number>();
  const errors: string[] = [];
  for (const p of given) places.set(p.id, p);
  const blockers = buildingBlockers(city.layout);
  for (const def of defs) {
    const from = def.from ? places.get(def.from.place) : undefined;
    if (def.from && !from) {
      errors.push(`place ${def.id}: from "${def.from.place}" is not resolved yet`);
      continue;
    }
    const ok = (x: number, z: number): boolean => {
      if (city.terrain.districtAt(x, z) !== def.district) return false;
      if (!def.from || !from) return true;
      const d = Math.hypot(x - from.x, z - from.z);
      if (d < def.from.min || d > def.from.max) return false;
      if (def.from.side) {
        const along = (x - from.x) * Math.sin(from.yaw) + (z - from.z) * Math.cos(from.yaw);
        if ((def.from.side === 'ahead') !== along > 0) return false;
      }
      return !def.from.clear || !blockers.crosses(from.x, from.z, x, z);
    };
    // Water has no district (the place keeps one as a label for the map).
    const okWater = (x: number, z: number): boolean => {
      if (!def.from || !from) return true;
      const d = Math.hypot(x - from.x, z - from.z);
      return d >= def.from.min && d <= def.from.max;
    };
    // Ahead / behind along a road: street places also run the same way as the other place.
    const along = def.from?.side !== undefined && from !== undefined;
    const facing = (yaw: number): boolean => !along || !from || Math.cos(yaw - from.yaw) > 0.5;
    let best: Candidate | null = null;
    switch (def.kind) {
      case 'sidewalk':
        best = nearestSidewalk(def, city, ok);
        break;
      case 'lane':
        best = nearestLanePoint(def, city, ok, facing);
        break;
      case 'curb':
        best = nearestSpot('curb', def, city, ok, facing) ?? nearestLanePoint(def, city, ok, facing);
        break;
      case 'mooring':
        best = nearestSpot('boat', def, city, okWater, facing);
        break;
      case 'point':
        best = ok(def.near.x, def.near.z)
          ? { x: def.near.x, y: city.terrain.heightAt(def.near.x, def.near.z), z: def.near.z, yaw: 0 }
          : null;
        break;
      case 'roof':
        best = nearestRoof(def, city, ok);
        break;
      case 'water':
        best = nearestWater(def, city, okWater);
        break;
    }
    // Water faces the place it relates to; roofs keep their long axis (actor offsets stay on top).
    if (best && from && def.kind === 'water') best.yaw = Math.atan2(from.x - best.x, from.z - best.z);
    const moved = best ? Math.hypot(best.x - def.near.x, best.z - def.near.z) : Infinity;
    if (!best || moved > PLACES.maxSnap) {
      errors.push(
        `place ${def.id}: no ${def.kind} spot in ${def.district} near (${def.near.x}, ${def.near.z})`,
      );
      continue;
    }
    places.set(def.id, { id: def.id, name: def.name, x: best.x, y: best.y, z: best.z, yaw: best.yaw });
    snap.set(def.id, moved);
  }
  return { places, snap, errors };
}

/** Sidewalk node nearest `near` (facing the street). */
function nearestSidewalk(
  def: PlaceDef,
  city: PlaceCity,
  ok: (x: number, z: number) => boolean,
): Candidate | null {
  let best: Candidate | null = null;
  let bestD = Infinity;
  for (const n of city.layout.sidewalks) {
    if (n.links.length < PLACES.sidewalkLinks) continue;
    const d = (n.x - def.near.x) ** 2 + (n.z - def.near.z) ** 2;
    if (d >= bestD || !ok(n.x, n.z)) continue;
    bestD = d;
    best = { x: n.x, y: n.y, z: n.z, yaw: Math.PI };
  }
  if (best) best.yaw = faceStreet(city.net, best.x, best.z, best.yaw);
  return best;
}

const scratchLanes: number[] = [];
const scratchProj: LaneProjection = { s: 0, lat: 0, dist: 0 };
const scratchPoint = createLanePoint();

/** Point on an ordinary lane (not a junction connector, away from the lane ends) nearest `near`. */
function nearestLanePoint(
  def: PlaceDef,
  city: PlaceCity,
  ok: (x: number, z: number) => boolean,
  facing: (yaw: number) => boolean,
): Candidate | null {
  const net = city.net;
  net.lanesNear(def.near.x, def.near.z, PLACES.maxSnap, scratchLanes);
  const lanes = [...scratchLanes].sort((a, b) => a - b);
  let best: Candidate | null = null;
  let bestD = Infinity;
  for (const lane of lanes) {
    if (net.connector[lane]) continue;
    const len = net.length[lane];
    if (len < PLACES.laneMargin * 2 + 1) continue;
    for (let s = PLACES.laneMargin; s <= len - PLACES.laneMargin; s += PLACES.laneStep) {
      net.sample(lane, s, scratchPoint);
      const d = (scratchPoint.x - def.near.x) ** 2 + (scratchPoint.z - def.near.z) ** 2;
      if (d >= bestD || !ok(scratchPoint.x, scratchPoint.z)) continue;
      if (!facing(Math.atan2(scratchPoint.dx, scratchPoint.dz))) continue;
      bestD = d;
      best = {
        x: scratchPoint.x,
        y: scratchPoint.y,
        z: scratchPoint.z,
        yaw: Math.atan2(scratchPoint.dx, scratchPoint.dz),
      };
    }
  }
  return best;
}

/** Kerb parking spot (or boat mooring beside a pier) nearest `near`. */
function nearestSpot(
  kind: 'curb' | 'boat',
  def: PlaceDef,
  city: PlaceCity,
  ok: (x: number, z: number) => boolean,
  facing: (yaw: number) => boolean,
): Candidate | null {
  let best: Candidate | null = null;
  let bestD = Infinity;
  for (const s of city.parking) {
    if (s.kind !== kind) continue;
    const d = (s.x - def.near.x) ** 2 + (s.z - def.near.z) ** 2;
    if (d >= bestD || !ok(s.x, s.z) || !facing(s.yaw)) continue;
    bestD = d;
    best = { x: s.x, y: s.y, z: s.z, yaw: s.yaw };
  }
  return best;
}

/**
 * Middle of the top tier of the flat-roofed building nearest `near` (houses have pitched roofs),
 * kept `roofInset` inside the edge, within the height range, with nothing standing on the spot.
 */
function nearestRoof(
  def: PlaceDef,
  city: PlaceCity,
  ok: (x: number, z: number) => boolean,
): Candidate | null {
  const [lo, hi] = def.height ?? PLACES.roofHeight;
  let best: Candidate | null = null;
  let bestD = Infinity;
  const clear = (x: number, y: number, z: number): boolean =>
    city.layout.props.every(
      (p) => Math.abs(p.y - y) > 0.5 || (p.x - x) ** 2 + (p.z - z) ** 2 > PLACES.roofClear ** 2,
    );
  for (const b of city.layout.buildings) {
    if (b.roof !== 'flat' || b.style === 'house' || b.height < lo || b.height > hi) continue;
    const top = b.tiers[b.tiers.length - 1];
    if (!top) continue;
    const usable = insetPolygon(top.footprint, PLACES.roofInset);
    if (!usable) continue;
    const c = centroid(usable);
    if (!pointInPolygon(c, usable)) continue;
    const d = (c.x - def.near.x) ** 2 + (c.z - def.near.z) ** 2;
    const y = b.baseY + top.top;
    if (d >= bestD || !ok(c.x, c.z) || !clear(c.x, y, c.z)) continue;
    bestD = d;
    // Facing along the roof's long side: forward offsets run the length of it.
    const box = minAreaRect(usable);
    best = { x: c.x, y, z: c.z, yaw: Math.atan2(box.axis.x, box.axis.z) };
  }
  return best;
}

const WATER_RING = 8;

/** Open water nearest `near`: the spot and a ring of `clearance` around it are all water. */
function nearestWater(
  def: PlaceDef,
  city: PlaceCity,
  ok: (x: number, z: number) => boolean,
): Candidate | null {
  const t = city.terrain;
  const clearance = def.clearance ?? PLACES.waterClearance;
  const step = PLACES.waterStep;
  const span = Math.floor(PLACES.maxSnap / step);
  let best: Candidate | null = null;
  let bestD = Infinity;
  for (let i = -span; i <= span; i++) {
    for (let k = -span; k <= span; k++) {
      const x = def.near.x + i * step;
      const z = def.near.z + k * step;
      const d = (x - def.near.x) ** 2 + (z - def.near.z) ** 2;
      if (d >= bestD || t.isLand(x, z) || !ok(x, z)) continue;
      let open = true;
      for (let n = 0; n < WATER_RING && open; n++) {
        const ang = (n / WATER_RING) * Math.PI * 2;
        if (t.isLand(x + Math.cos(ang) * clearance, z + Math.sin(ang) * clearance)) open = false;
      }
      if (!open) continue;
      bestD = d;
      best = { x, y: t.waterLevel, z, yaw: 0 };
    }
  }
  return best;
}

/** Yaw (0 = +Z) from (x, z) toward the nearest lane within 30 m, else `fallback`. */
function faceStreet(net: LaneNetwork, x: number, z: number, fallback: number): number {
  net.lanesNear(x, z, 30, scratchLanes);
  let bestD = Infinity;
  let yaw = fallback;
  for (const lane of scratchLanes) {
    const p = net.project(lane, x, z, scratchProj);
    if (p.dist >= bestD || p.dist < 0.5) continue;
    net.sample(lane, p.s, scratchPoint);
    bestD = p.dist;
    yaw = Math.atan2(scratchPoint.x - x, scratchPoint.z - z);
  }
  return yaw;
}

/** Building ground footprints with bounding boxes, for line-of-walk checks. */
function buildingBlockers(layout: CityLayout): {
  crosses(ax: number, az: number, bx: number, bz: number): boolean;
} {
  const polys: (readonly Vec2[])[] = [];
  const box: number[] = [];
  for (const b of layout.buildings) {
    const fp = b.tiers[0]?.footprint;
    if (!fp || fp.length < 3) continue;
    let x0 = Infinity;
    let z0 = Infinity;
    let x1 = -Infinity;
    let z1 = -Infinity;
    for (const p of fp) {
      x0 = Math.min(x0, p.x);
      z0 = Math.min(z0, p.z);
      x1 = Math.max(x1, p.x);
      z1 = Math.max(z1, p.z);
    }
    polys.push(fp);
    box.push(x0, z0, x1, z1);
  }
  const a: Vec2 = { x: 0, z: 0 };
  const b: Vec2 = { x: 0, z: 0 };
  return {
    crosses(ax, az, bx, bz) {
      a.x = ax;
      a.z = az;
      b.x = bx;
      b.z = bz;
      const sx0 = Math.min(ax, bx);
      const sx1 = Math.max(ax, bx);
      const sz0 = Math.min(az, bz);
      const sz1 = Math.max(az, bz);
      for (let i = 0; i < polys.length; i++) {
        const o = i * 4;
        if (box[o] > sx1 || box[o + 2] < sx0 || box[o + 1] > sz1 || box[o + 3] < sz0) continue;
        const fp = polys[i];
        if (pointInPolygon(b, fp)) return true;
        for (let k = 0; k < fp.length; k++) {
          if (segmentIntersection(a, b, fp[k], fp[(k + 1) % fp.length])) return true;
        }
      }
      return false;
    },
  };
}
