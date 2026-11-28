/**
 * Cover positions for fighters. A point is a standing spot beside an obstacle; `nx, nz` points
 * from the spot into the obstacle (the side it protects from). Low cover (crates, car bonnets)
 * is used crouched and peeked over by standing up; high cover (walls, building corners) is
 * peeked around by stepping out sideways along `px, pz`.
 */
export interface CoverPoint {
  x: number;
  y: number;
  z: number;
  nx: number;
  nz: number;
  low: boolean;
  /** Step that peeks out from high cover (zero for low cover). */
  px: number;
  pz: number;
  /** A moving obstacle (a vehicle): rebuilt every query. */
  dynamic: boolean;
}

export const COVER = {
  /** Distance of the spot from the obstacle face (capsule radius + a margin). */
  offset: 0.55,
  /** Spacing of spots along a low face (m). */
  spacing: 1.4,
  /** Obstacles lower than this are low cover (crouch behind). */
  lowHeight: 1.45,
  /** Obstacles lower than this are no cover at all. */
  minHeight: 0.85,
  /** Sideways step to peek around a corner (m). */
  peek: 0.8,
  /** Spots this close to a face end can peek around it. */
  corner: 0.45,
} as const;

/**
 * Cover around an oriented box obstacle (centre, half extents along its local x/z, yaw about +Y
 * with yaw 0 = local axes aligned with world X/Z, height). Low boxes get spots along every face;
 * tall ones only at the face ends (to peek around).
 */
export function coverFromBox(
  cx: number,
  cz: number,
  baseY: number,
  hx: number,
  hz: number,
  yaw: number,
  height: number,
  out: CoverPoint[],
  dynamic = false,
): void {
  if (height < COVER.minHeight) return;
  const low = height < COVER.lowHeight;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  // Local +X and +Z in world space (rotation about Y).
  const ax = c;
  const az = -s;
  const bx = s;
  const bz = c;
  const faces: [number, number, number, number][] = [
    // outward normal (local x, z), half length along the face, distance to the face
    [1, 0, hz, hx],
    [-1, 0, hz, hx],
    [0, 1, hx, hz],
    [0, -1, hx, hz],
  ];
  for (const [lx, lz, half, dist] of faces) {
    const nx = ax * lx + bx * lz;
    const nz = az * lx + bz * lz;
    // Tangent along the face.
    const tx = -nz;
    const tz = nx;
    const fx = cx + nx * dist;
    const fz = cz + nz * dist;
    const usable = half - COVER.corner * 0.5;
    if (usable <= 0) continue;
    if (low) {
      const n = Math.max(1, Math.round((2 * usable) / COVER.spacing));
      for (let i = 0; i < n; i++) {
        const t = n === 1 ? 0 : -usable + (2 * usable * i) / (n - 1);
        out.push(
          point(
            fx + tx * t + nx * COVER.offset,
            baseY,
            fz + tz * t + nz * COVER.offset,
            -nx,
            -nz,
            true,
            0,
            0,
            dynamic,
          ),
        );
      }
    } else {
      for (const side of [-1, 1]) {
        const t = side * Math.max(0, half - COVER.corner);
        out.push(
          point(
            fx + tx * t + nx * COVER.offset,
            baseY,
            fz + tz * t + nz * COVER.offset,
            -nx,
            -nz,
            false,
            tx * side * COVER.peek,
            tz * side * COVER.peek,
            dynamic,
          ),
        );
      }
    }
  }
}

/**
 * Corner cover of a building footprint (CCW polygon in x/z maths orientation): two spots at each
 * convex corner, one on each wall, peeking around the corner.
 */
export function coverFromFootprint(
  polygon: readonly { x: number; z: number }[],
  baseY: number,
  out: CoverPoint[],
): void {
  const n = polygon.length;
  if (n < 3) return;
  // Winding: +1 for CCW (positive signed area in x/z maths orientation), −1 for CW.
  let area2 = 0;
  for (let i = 0, j = n - 1; i < n; j = i++)
    area2 += polygon[j].x * polygon[i].z - polygon[i].x * polygon[j].z;
  const w = area2 >= 0 ? 1 : -1;
  for (let i = 0; i < n; i++) {
    const prev = polygon[(i + n - 1) % n];
    const v = polygon[i];
    const next = polygon[(i + 1) % n];
    const e1x = v.x - prev.x;
    const e1z = v.z - prev.z;
    const e2x = next.x - v.x;
    const e2z = next.z - v.z;
    const l1 = Math.hypot(e1x, e1z);
    const l2 = Math.hypot(e2x, e2z);
    if (l1 < 2.5 || l2 < 2.5) continue;
    // Convex corner: a turn toward the inside (positive cross product for a CCW polygon).
    if ((e1x * e2z - e1z * e2x) * w <= 0) continue;
    const d1x = e1x / l1;
    const d1z = e1z / l1;
    const d2x = e2x / l2;
    const d2z = e2z / l2;
    // Outward normals: perpendicular (−dz, dx) is the inward side of a CCW polygon.
    const o1x = d1z * w;
    const o1z = -d1x * w;
    const o2x = d2z * w;
    const o2z = -d2x * w;
    // On the incoming wall, just before the corner; peek forward past it.
    out.push(
      point(
        v.x - d1x * COVER.corner + o1x * COVER.offset,
        baseY,
        v.z - d1z * COVER.corner + o1z * COVER.offset,
        -o1x,
        -o1z,
        false,
        d1x * COVER.peek,
        d1z * COVER.peek,
        false,
      ),
    );
    // On the outgoing wall, just after the corner; peek back past it.
    out.push(
      point(
        v.x + d2x * COVER.corner + o2x * COVER.offset,
        baseY,
        v.z + d2z * COVER.corner + o2z * COVER.offset,
        -o2x,
        -o2z,
        false,
        -d2x * COVER.peek,
        -d2z * COVER.peek,
        false,
      ),
    );
  }
}

function point(
  x: number,
  y: number,
  z: number,
  nx: number,
  nz: number,
  low: boolean,
  px: number,
  pz: number,
  dynamic: boolean,
): CoverPoint {
  return { x, y, z, nx, nz, low, px, pz, dynamic };
}

/** Static cover points in a uniform grid for radius queries. */
export class CoverIndex {
  readonly points: CoverPoint[] = [];
  private readonly cells = new Map<number, number[]>();

  constructor(private readonly cellSize = 16) {}

  add(points: readonly CoverPoint[]): void {
    for (const p of points) {
      const i = this.points.length;
      this.points.push(p);
      const key = this.key(Math.floor(p.x / this.cellSize), Math.floor(p.z / this.cellSize));
      let cell = this.cells.get(key);
      if (!cell) {
        cell = [];
        this.cells.set(key, cell);
      }
      cell.push(i);
    }
  }

  /** Points within `radius` of (x, z), appended to `out`. */
  near(x: number, z: number, radius: number, out: CoverPoint[]): void {
    const s = this.cellSize;
    const x0 = Math.floor((x - radius) / s);
    const x1 = Math.floor((x + radius) / s);
    const z0 = Math.floor((z - radius) / s);
    const z1 = Math.floor((z + radius) / s);
    const r2 = radius * radius;
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const cell = this.cells.get(this.key(cx, cz));
        if (!cell) continue;
        for (const i of cell) {
          const p = this.points[i];
          if ((p.x - x) ** 2 + (p.z - z) ** 2 <= r2) out.push(p);
        }
      }
    }
  }

  private key(cx: number, cz: number): number {
    return (cx + 32768) * 65536 + (cz + 32768);
  }
}
