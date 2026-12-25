import { clamp } from '../../core/math';
import { SpatialHash2D } from '../../core/spatial-hash';
import { Group, interactionGroups } from '../../physics/collision-groups';
import { createRayHit, type PhysicsWorld } from '../../physics/physics-world';
import type { VehicleInstance } from '../../vehicles/vehicle-manager';
import type { CityLayout } from '../../world/gen/types';
import type { Nearby } from '../nearby';
import type { Escape } from './escape';
import type { SidewalkNav } from './sidewalk-nav';

const WALLS = interactionGroups(0xffff, Group.WORLD);
const SOLID = interactionGroups(0xffff, Group.WORLD | Group.PROP | Group.VEHICLE);

const SHELTER = {
  /** How far people run to a corner, along the sidewalk, and to a car or a shop door, straight (m). */
  corner: 40,
  near: 15,
  /** Corners looked at in one go (a line of sight each). */
  tries: 5,
  /** Whoever is out of sight already stays there. */
  here: 0.9,
  /** A car hides them this far behind its side (m). */
  behind: 0.7,
  /** Nobody hides so close to the danger (m), nor runs past it. */
  least: 5,
  past: 0.8,
} as const;

export type ShelterKind = 'here' | 'corner' | 'car' | 'door';

/** A place where a danger does not see somebody. */
export interface Shelter {
  kind: ShelterKind;
  x: number;
  z: number;
  /** The sidewalk node at the corner (−1: straight there). */
  node: number;
  /** How good it is (0..1): the nearer the better. */
  quality: number;
}

/** An entrance: where somebody stands in it, and the way out of the building. */
export interface Door {
  x: number;
  z: number;
  nx: number;
  nz: number;
}

/** The entrances of the shops: they are under their signs. */
export function shopDoors({ signs }: Pick<CityLayout, 'signs'>): Door[] {
  return signs
    .filter((s) => !s.billboard)
    .map(({ x, z, rotY }) => {
      const nx = Math.sin(rotY);
      const nz = Math.cos(rotY);
      return { x: x + nx * 0.35, z: z + nz * 0.35, nx, nz };
    });
}

/** Where people can hide: behind the next corner, behind a car, in the door of a shop. */
export class Shelters {
  private readonly grid: SpatialHash2D;
  private readonly found: number[] = [];
  private readonly vehicles: VehicleInstance[] = [];
  private readonly hit = createRayHit();
  private readonly at = { x: 0, y: 0, z: 0 };

  constructor(
    private readonly nav: SidewalkNav,
    private readonly nearby: Nearby,
    private readonly physics: PhysicsWorld,
    private readonly doors: readonly Door[],
  ) {
    this.grid = new SpatialHash2D(16, Math.max(1, doors.length));
    doors.forEach((d, i) => this.grid.insertPoint(i, d.x, d.z));
  }

  /** A wall between (x, z) and (toX, toZ), at the height of people who stand at `y`. */
  hidden(x: number, z: number, toX: number, toZ: number, y: number): boolean {
    const dx = toX - x;
    const dz = toZ - z;
    const d = Math.hypot(dx, dz);
    if (d < 1) return false;
    return this.physics.castRay(x, y + 1.5, z, dx / d, 0, dz / d, d - 0.4, this.hit, WALLS);
  }

  /** The best place to hide from (x, z) for somebody at `from`, given the ways out from there. */
  find(from: { x: number; y: number; z: number }, x: number, z: number, escape: Escape): Shelter | null {
    if (this.hidden(x, z, from.x, from.z, from.y))
      return { kind: 'here', x: from.x, z: from.z, node: -1, quality: SHELTER.here };
    let best: Shelter | null = null;
    const offer = (
      kind: ShelterKind,
      sx: number,
      sz: number,
      node: number,
      way: number,
      reach: number,
    ): void => {
      const quality = clamp(1.05 - (0.75 * way) / reach, 0, 1);
      if (!best || quality > best.quality) best = { kind, x: sx, z: sz, node, quality };
    };
    const { x: px, z: pz, y } = from;
    this.grid.queryRadius(px, pz, SHELTER.near, this.found);
    for (const i of this.found) {
      const { x: sx, z: sz } = this.doors[i];
      const way = Math.hypot(sx - px, sz - pz);
      if (way > SHELTER.near || !this.leadsAway(px, pz, sx, sz, x, z)) continue;
      if (this.clearWay(px, y, pz, sx, sz)) offer('door', sx, sz, -1, way, SHELTER.near);
    }
    for (const v of this.nearby.vehiclesWithin(px, pz, SHELTER.near, this.vehicles)) {
      if (v.onFire || v.sim.speed > 0.5 || v.def.kind === 'boat' || v.def.height < 1.2) continue;
      const t = v.sim.body.translation(this.at);
      const d = Math.hypot(t.x - x, t.z - z);
      if (d < SHELTER.least) continue;
      const ux = (t.x - x) / d;
      const uz = (t.z - z) / d;
      const q = v.sim.body.rotation();
      const fx = 2 * (q.x * q.z + q.w * q.y);
      const fz = 1 - 2 * (q.x * q.x + q.y * q.y);
      // To the far side of it, seen from the danger.
      const along = Math.abs(ux * fx + uz * fz);
      const across = Math.sqrt(Math.max(0, 1 - along * along));
      const half = Math.min(
        v.def.length / 2 / Math.max(along, 1e-3),
        v.def.width / 2 / Math.max(across, 1e-3),
      );
      const sx = t.x + ux * (half + SHELTER.behind);
      const sz = t.z + uz * (half + SHELTER.behind);
      const way = Math.hypot(sx - px, sz - pz);
      if (way > SHELTER.near || !this.leadsAway(px, pz, sx, sz, x, z)) continue;
      if (!this.physics.overlapsSphere(sx, y + 0.9, sz, 0.3, SOLID))
        offer('car', sx, sz, -1, way, SHELTER.near);
    }
    let tries = 0;
    for (const node of escape.reached) {
      const way = escape.costOf(node);
      if (way > SHELTER.corner || tries >= SHELTER.tries) break;
      const sx = this.nav.x[node];
      const sz = this.nav.z[node];
      if (Math.hypot(sx - x, sz - z) < SHELTER.least) continue;
      tries++;
      if (!this.hidden(x, z, sx, sz, this.nav.y[node])) continue;
      offer('corner', sx, sz, node, way, SHELTER.corner);
      break;
    }
    return best;
  }

  /** The way from (px, pz) to (sx, sz) does not lead past (x, z), and it is not next to it. */
  private leadsAway(px: number, pz: number, sx: number, sz: number, x: number, z: number): boolean {
    if (Math.hypot(sx - x, sz - z) < SHELTER.least) return false;
    const dx = sx - px;
    const dz = sz - pz;
    const u = clamp(((x - px) * dx + (z - pz) * dz) / Math.max(1e-6, dx * dx + dz * dz), 0, 1);
    const nearest = Math.hypot(px + dx * u - x, pz + dz * u - z);
    return nearest >= SHELTER.past * Math.min(SHELTER.least * 2, Math.hypot(px - x, pz - z));
  }

  private clearWay(px: number, y: number, pz: number, sx: number, sz: number): boolean {
    const dx = sx - px;
    const dz = sz - pz;
    const d = Math.hypot(dx, dz);
    return d < 1 || !this.physics.castRay(px, y + 0.9, pz, dx / d, 0, dz / d, d - 0.5, this.hit, SOLID);
  }
}
