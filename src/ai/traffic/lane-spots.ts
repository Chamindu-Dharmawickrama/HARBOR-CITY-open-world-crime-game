import { createLanePoint, type LaneNetwork } from './lane-network';

export const LANE_SPOTS = {
  /** Spots along each lane (m), kept this far from its ends (junctions). */
  spacing: 6,
  ends: 8,
  /** A metre up or down counts as this many along the ground. */
  level: 3,
  /** Never test more than this many. */
  tries: 120,
} as const;

interface Spot {
  x: number;
  y: number;
  z: number;
  yaw: number;
  d2: number;
}

/**
 * Spots on the road around a point, nearest first (where a stranded vehicle is put back). Junction
 * connectors are left out: nobody wants to be set down in the middle of a crossing.
 */
export class LaneSpots {
  private readonly lanes: number[] = [];
  private readonly point = createLanePoint();

  constructor(private readonly net: LaneNetwork) {}

  /** Visits spots within `radius` of (x, y, z) until `accept` takes one; the same level first (bridges). */
  nearest(
    x: number,
    y: number,
    z: number,
    radius: number,
    accept: (x: number, y: number, z: number, yaw: number) => boolean,
  ): boolean {
    const net = this.net;
    const spots: Spot[] = [];
    for (const lane of net.lanesNear(x, z, radius, this.lanes)) {
      if (net.connector[lane]) continue;
      for (let s = LANE_SPOTS.ends; s <= net.length[lane] - LANE_SPOTS.ends; s += LANE_SPOTS.spacing) {
        const p = net.sample(lane, s, this.point);
        const d2 = (p.x - x) ** 2 + (p.z - z) ** 2 + ((p.y - y) * LANE_SPOTS.level) ** 2;
        if (d2 <= radius * radius) spots.push({ x: p.x, y: p.y, z: p.z, yaw: Math.atan2(p.dx, p.dz), d2 });
      }
    }
    spots.sort((a, b) => a.d2 - b.d2);
    for (let i = 0; i < Math.min(spots.length, LANE_SPOTS.tries); i++) {
      const s = spots[i];
      if (accept(s.x, s.y, s.z, s.yaw)) return true;
    }
    return false;
  }
}
