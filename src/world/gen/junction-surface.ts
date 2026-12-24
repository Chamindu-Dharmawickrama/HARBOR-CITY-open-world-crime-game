import type { Point3 } from './centerline';
import { hypot, type Polygon, type Vec2 } from './geometry2d';
import { TRENCH_CAP_WIDTH, TRENCH_WALL_OFFSET } from './road-network';
import type { RoadChain } from './types';

/** The end of a road at a junction: the middle of its last edge, and how it goes on from there. */
export interface RoadEnd extends Point3 {
  /** Unit vector along the road, away from the junction. */
  dirX: number;
  dirZ: number;
  /** Half the width of the road (m). */
  half: number;
  /** Rise of the road per metre away from the junction. */
  slope: number;
}

/** Farther than this from every road the junction is the plane that fits the roads best (m). */
const BLEND = 4;
/** Keeps the weights finite on the edge of a road (m²). */
const TOUCHING = 1e-4;
/** A junction that is this close to its plane needs no finer surface (m). */
const FLAT_ENOUGH = 0.015;

/** The end of a road whose centre line begins at the junction (`line` = from the junction outward). */
export function roadEnd(line: readonly Point3[], half: number): RoadEnd {
  const [p, q] = line;
  const length = Math.max(1e-6, hypot(q.x - p.x, q.z - p.z));
  return {
    x: p.x,
    y: p.y,
    z: p.z,
    dirX: (q.x - p.x) / length,
    dirZ: (q.z - p.z) / length,
    half,
    slope: (q.y - p.y) / length,
  };
}

/**
 * How the surface of a junction lies. The roads end 10 to 25 m before the node, each at its own height
 * on the hillside, so a level junction would meet them with a step (up to 2.5 m). This surface
 * continues every road at the height where it ends, and lies between them on the plane that fits
 * them best. Lanes and ground mesh both take their heights from it.
 */
export class JunctionSurface {
  private readonly riseX: number;
  private readonly riseZ: number;
  /** True if a plane is all it takes. */
  readonly plane: boolean;

  constructor(
    private readonly node: Point3,
    readonly ends: readonly RoadEnd[],
  ) {
    // Least squares through the node; the small term keeps roads that lie in one line solvable.
    let xx = 1;
    let xz = 0;
    let zz = 1;
    let xy = 0;
    let zy = 0;
    for (const e of ends) {
      const dx = e.x - node.x;
      const dz = e.z - node.z;
      xx += dx * dx;
      xz += dx * dz;
      zz += dz * dz;
      xy += dx * (e.y - node.y);
      zy += dz * (e.y - node.y);
    }
    const det = xx * zz - xz * xz;
    this.riseX = (xy * zz - zy * xz) / det;
    this.riseZ = (zy * xx - xy * xz) / det;
    this.plane = ends.every((e) =>
      [-1, 1].every((side) => {
        const x = e.x - e.dirZ * e.half * side;
        const z = e.z + e.dirX * e.half * side;
        return Math.abs(this.planeAt(x, z) - e.y) < FLAT_ENOUGH;
      }),
    );
  }

  private planeAt(x: number, z: number): number {
    return this.node.y + (x - this.node.x) * this.riseX + (z - this.node.z) * this.riseZ;
  }

  heightAt(x: number, z: number): number {
    let weights = 1 / (BLEND * BLEND);
    let sum = weights * this.planeAt(x, z);
    for (const e of this.ends) {
      const dx = x - e.x;
      const dz = z - e.z;
      const out = dx * e.dirX + dz * e.dirZ;
      const beside = Math.abs(dz * e.dirX - dx * e.dirZ) - e.half;
      const away = hypot(Math.max(0, -out), Math.max(0, beside));
      const w = 1 / (away * away + TOUCHING);
      weights += w;
      sum += w * (e.y + out * e.slope);
    }
    return sum / weights;
  }
}

/**
 * The outline of a junction (CCW): the ends of its roads in turn. Where two neighbours are more than half
 * a turn apart, it goes round the outside of the bend past the node.
 */
export function junctionOutline(node: Vec2, ends: readonly RoadEnd[]): Polygon {
  const angle = (e: RoadEnd): number => Math.atan2(e.z - node.z, e.x - node.x);
  const order = [...ends].sort((a, b) => angle(a) - angle(b));
  const outline: Polygon = [];
  // `side` 1 = the edge of the road that comes later in the turn, -1 = the one before.
  const edge = (p: Vec2, e: RoadEnd, side: number): Vec2 => ({
    x: p.x - e.dirZ * e.half * side,
    z: p.z + e.dirX * e.half * side,
  });
  order.forEach((e, i) => {
    outline.push(edge(e, e, -1), edge(e, e, 1));
    const next = order[(i + 1) % order.length];
    let gap = angle(next) - angle(e);
    if (gap <= 0) gap += Math.PI * 2;
    if (gap > Math.PI + 0.02) outline.push(edge(node, e, 1), edge(node, next, -1));
    // Nearly straight on into a wider road (a tunnel between its walls): full width up to the node.
    else if (gap > Math.PI - 0.4 && Math.abs(e.half - next.half) > 1)
      outline.push(e.half > next.half ? edge(node, e, 1) : edge(node, next, -1));
  });
  return outline;
}

/** The ends of the roads at every junction, by node; `centerlines` as `chainCenterline` gives them, per chain. */
export function roadEnds(
  junctionNodes: Iterable<number>,
  chains: readonly RoadChain[],
  centerlines: readonly (readonly Point3[])[],
): Map<number, RoadEnd[]> {
  const ends = new Map<number, RoadEnd[]>();
  for (const node of junctionNodes) ends.set(node, []);
  chains.forEach((chain, i) => {
    const line = centerlines[i];
    if (line.length < 2) return;
    // At a tunnel the ground is cut out up to the walls of the trench: the junction covers that too.
    const half = chain.width / 2 + (chain.cls === 'tunnel' ? TRENCH_WALL_OFFSET + TRENCH_CAP_WIDTH : 0);
    ends.get(chain.nodes[0])?.push(roadEnd(line, half));
    ends.get(chain.nodes[chain.nodes.length - 1])?.push(roadEnd([...line].reverse(), half));
  });
  return ends;
}

/** The surface of every junction, by node. */
export function junctionSurfaces(
  nodes: readonly Point3[],
  ends: ReadonlyMap<number, readonly RoadEnd[]>,
): Map<number, JunctionSurface> {
  return new Map([...ends].map(([node, list]) => [node, new JunctionSurface(nodes[node], list)]));
}
