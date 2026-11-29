import type { CityLayout, DistrictId } from '../world/gen/types';
import { emptyLocation, type LaneRouter } from './lane-router';
import { createLanePoint } from '../ai/traffic/lane-network';

export type ServiceKind = 'station' | 'hospital' | 'freshCoat';

/** A place the police side of the game uses (content/police.ts). */
export interface ServiceDef {
  readonly kind: ServiceKind;
  readonly name: string;
  readonly district: DistrictId;
  /** It is placed at the sidewalk (stations, hospitals) or street lane (Fresh Coat) nearest this. */
  readonly near: { readonly x: number; readonly z: number };
}

/** A service placed in the generated city. */
export interface ServiceSpot {
  readonly def: ServiceDef;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Facing (stations, hospitals: the respawn yaw) or the street direction (Fresh Coat). */
  readonly yaw: number;
}

/**
 * Places every service: stations and hospitals on the nearest well-connected sidewalk node,
 * Fresh Coat bays on the nearest ordinary street lane (not a junction connector).
 */
export function placeServices(
  defs: readonly ServiceDef[],
  layout: CityLayout,
  router: LaneRouter,
): ServiceSpot[] {
  const out: ServiceSpot[] = [];
  const loc = emptyLocation();
  const p = createLanePoint();
  for (const def of defs) {
    if (def.kind === 'freshCoat') {
      if (!router.locate(def.near.x, def.near.z, 160, loc, 0, 0, false)) continue;
      const net = router.net;
      const s = Math.min(Math.max(loc.s, 8), Math.max(8, net.length[loc.lane] - 8));
      net.sample(loc.lane, s, p);
      out.push({ def, x: p.x, y: p.y, z: p.z, yaw: Math.atan2(p.dx, p.dz) });
      continue;
    }
    let best = -1;
    let bestD = Infinity;
    layout.sidewalks.forEach((n, i) => {
      if (n.links.length < 2) return;
      const d = (n.x - def.near.x) ** 2 + (n.z - def.near.z) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    const node = layout.sidewalks[best];
    if (!node) continue;
    out.push({ def, x: node.x, y: node.y, z: node.z, yaw: Math.PI });
  }
  return out;
}

/** The nearest service of a kind to (x, z), or null. */
export function nearestService(
  spots: readonly ServiceSpot[],
  kind: ServiceKind,
  x: number,
  z: number,
): ServiceSpot | null {
  let best: ServiceSpot | null = null;
  let bestD = Infinity;
  for (const s of spots) {
    if (s.def.kind !== kind) continue;
    const d = (s.x - x) ** 2 + (s.z - z) ** 2;
    if (d < bestD) {
      bestD = d;
      best = s;
    }
  }
  return best;
}
