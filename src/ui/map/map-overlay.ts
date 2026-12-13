import type { BlipKind } from './map-painter';

export interface Blip {
  kind: BlipKind;
  x: number;
  z: number;
  /** Kept on the minimap's rim when out of range (objectives, waypoint, safehouses). */
  edge: boolean;
}

/** Most route points kept (a cross-city drive is ~300 lane points). */
const MAX_ROUTE_POINTS = 2048;

/**
 * Everything drawn over the map, refilled by the game each frame and shared by the minimap and
 * the full map: blips (pooled), the GPS route, the police search area, the waypoint and the player.
 */
export class MapOverlay {
  private readonly pool: Blip[] = [];
  count = 0;
  readonly route = new Float32Array(MAX_ROUTE_POINTS * 2);
  routeCount = 0;
  readonly search = { active: false, x: 0, z: 0, radius: 0 };
  readonly player = { x: 0, z: 0, heading: 0 };
  waypoint: { x: number; z: number } | null = null;

  get blips(): readonly Blip[] {
    return this.pool;
  }

  begin(): void {
    this.count = 0;
  }

  add(kind: BlipKind, x: number, z: number, edge = false): void {
    let b = this.pool[this.count];
    if (!b) {
      b = { kind, x, z, edge };
      this.pool.push(b);
    } else {
      b.kind = kind;
      b.x = x;
      b.z = z;
      b.edge = edge;
    }
    this.count++;
  }

  clearRoute(): void {
    this.routeCount = 0;
  }

  addRoutePoint(x: number, z: number): void {
    if (this.routeCount >= MAX_ROUTE_POINTS) return;
    const i = this.routeCount * 2;
    // Skip points closer than 2 m to the previous one.
    if (this.routeCount > 0) {
      const dx = x - this.route[i - 2];
      const dz = z - this.route[i - 1];
      if (dx * dx + dz * dz < 4) return;
    }
    this.route[i] = x;
    this.route[i + 1] = z;
    this.routeCount++;
  }
}
