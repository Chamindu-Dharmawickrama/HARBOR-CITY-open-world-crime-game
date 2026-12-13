import type { ParkingSpot } from '../world/gen/parking';
import type { CityLayout, DistrictId } from '../world/gen/types';
import type { ShopDef } from './shop';

/** A safehouse: save point (at the door) with a three-car garage bay beside it. */
export interface SafehouseDef {
  readonly id: string;
  readonly name: string;
  readonly district: DistrictId;
  readonly near: { readonly x: number; readonly z: number };
}

/** A point on the sidewalk (door markers, respawn spots). */
export interface PlacedSpot {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
}

export interface PlacedShop extends PlacedSpot {
  readonly def: ShopDef;
}

export interface PlacedSafehouse {
  readonly def: SafehouseDef;
  readonly door: PlacedSpot;
  /** Where stored cars come out and are put in (a parking spot by the door), or null. */
  readonly bay: (PlacedSpot & { readonly spot: number }) | null;
}

/** The well-connected sidewalk node nearest (x, z), excluding nodes within `avoid` of a taken point. */
export function sidewalkNear(
  layout: CityLayout,
  x: number,
  z: number,
  taken: readonly { x: number; z: number }[] = [],
  avoid = 0,
): PlacedSpot | null {
  let best: PlacedSpot | null = null;
  let bestD = Infinity;
  for (const n of layout.sidewalks) {
    if (n.links.length < 2) continue;
    const d = (n.x - x) ** 2 + (n.z - z) ** 2;
    if (d >= bestD) continue;
    if (taken.some((t) => (t.x - n.x) ** 2 + (t.z - n.z) ** 2 < avoid * avoid)) continue;
    bestD = d;
    best = { x: n.x, y: n.y, z: n.z, yaw: Math.PI };
  }
  return best;
}

/** Places shop doors on the sidewalk, at least 12 m apart. */
export function placeShops(defs: readonly ShopDef[], layout: CityLayout): PlacedShop[] {
  const out: PlacedShop[] = [];
  for (const def of defs) {
    const spot = sidewalkNear(layout, def.near.x, def.near.z, out, 12);
    if (spot) out.push({ def, ...spot });
  }
  return out;
}

/** Maximum distance from a safehouse door to its garage bay (m). */
export const BAY_REACH = 70;

/**
 * Places safehouse doors on the sidewalk and gives each the nearest kerb or lot parking spot
 * (within BAY_REACH) as its garage bay.
 */
export function placeSafehouses(
  defs: readonly SafehouseDef[],
  layout: CityLayout,
  parking: readonly ParkingSpot[],
  avoid: readonly { x: number; z: number }[] = [],
): PlacedSafehouse[] {
  const out: PlacedSafehouse[] = [];
  const usedSpots = new Set<number>();
  for (const def of defs) {
    const door = sidewalkNear(layout, def.near.x, def.near.z, avoid, 12);
    if (!door) continue;
    let bay: PlacedSafehouse['bay'] = null;
    let bestD = BAY_REACH * BAY_REACH;
    for (const s of parking) {
      if (s.kind === 'boat' || usedSpots.has(s.index)) continue;
      const d = (s.x - door.x) ** 2 + (s.z - door.z) ** 2;
      if (d >= bestD || Math.abs(s.y - door.y) > 4) continue;
      bestD = d;
      bay = { x: s.x, y: s.y, z: s.z, yaw: s.yaw, spot: s.index };
    }
    if (bay) usedSpots.add(bay.spot);
    out.push({ def, door, bay });
  }
  return out;
}
