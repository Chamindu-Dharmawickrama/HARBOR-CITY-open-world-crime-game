import type { Point3 } from './centerline';
import { add, distance, hypot, pointInPolygon, scale, sub, type Vec2 } from './geometry2d';

/** Most cars manage this radius with some lock to spare (m). */
const EASY = 5;
/** Lengths to try for the two arms of the curve, as shares of the way across the junction. */
const ARMS = [0.4, 0.25, 0.6, 0.85, 1.2, 1.7] as const;
/** A stub of a road may also be met at an angle. */
const STUB_ARMS = [...ARMS, 0] as const;
/** How much its direction counts. */
const STUB = 0.5;
const STEPS = 9;
/** Half the width of a car (m). */
const HALF_CAR = 0.9;
/** What a metre beside the road costs, compared with one radian that a car cannot turn. */
const OFF_ROAD = 0.15;
/** What each further length of the junction costs: of two good ways the short one. */
const LONGER = 0.12;
/** Good enough: no need to look for a better one. */
const FINE = 0.06;

/** The end of a lane at the junction. */
export interface LaneEnd {
  p: Point3;
  /** The way it runs there. */
  dir: Vec2;
  /** What is left of a road between two junctions that reach into each other. */
  stub: boolean;
}

/** A curve from one lane into another (cubic Bézier): starts at p0 toward c0, ends at p1 coming from c1. */
interface Curve {
  p0: Vec2;
  c0: Vec2;
  c1: Vec2;
  p1: Vec2;
}

const at = (c: Curve, t: number): Vec2 => {
  const u = 1 - t;
  const [a, b, d, e] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  return {
    x: a * c.p0.x + b * c.c0.x + d * c.c1.x + e * c.p1.x,
    z: a * c.p0.z + b * c.c0.z + d * c.c1.z + e * c.p1.z,
  };
};

/** How bad a curve is to drive; infinitely, if it is worse than `limit`. */
function cost(c: Curve, from: LaneEnd, to: LaneEnd, outline: readonly Vec2[], limit: number): number {
  let length = 0;
  let sum = 0;
  let p = c.p0;
  let heading = from.dir;
  for (let i = 1; i <= STEPS; i++) {
    if (sum > limit) return Infinity;
    const q = at(c, i / STEPS);
    const way = sub(q, p);
    const step = Math.max(1e-6, hypot(way.x, way.z));
    const next = scale(way, 1 / step);
    length += step;
    // The chord between two directions stands for the angle: the same on every machine.
    const turn = Math.max(0, distance(heading, next) - step / EASY);
    sum += i === 1 && from.stub ? turn * STUB : turn;
    const side = { x: -next.z * HALF_CAR, z: next.x * HALF_CAR };
    const mid = scale(add(p, q), 0.5);
    for (const s of [add(mid, side), sub(mid, side)]) if (!pointInPolygon(s, outline)) sum += OFF_ROAD * step;
    heading = next;
    p = q;
  }
  sum += Math.max(0, distance(heading, to.dir) - length / STEPS / EASY) * (to.stub ? STUB : 1);
  return sum + LONGER * (length / Math.max(1, distance(c.p0, c.p1)) - 1);
}

/**
 * The way through a junction from the end of one lane to the start of another: turns as gently as there is room
 * for inside the `outline` of the junction. Where a lane ends close to the corner the way swings out first, as a
 * driver does.
 */
export function junctionPath(
  from: LaneEnd,
  to: LaneEnd,
  outline: readonly Vec2[],
  segments: number,
): Point3[] {
  const across = distance(from.p, to.p);
  let best: Curve = { p0: from.p, c0: from.p, c1: to.p, p1: to.p };
  let least = Infinity;
  search: for (const i of from.stub ? STUB_ARMS : ARMS)
    for (const j of to.stub ? STUB_ARMS : ARMS) {
      const curve: Curve = {
        p0: from.p,
        c0: add(from.p, scale(from.dir, i * across)),
        c1: sub(to.p, scale(to.dir, j * across)),
        p1: to.p,
      };
      const c = cost(curve, from, to, outline, least);
      // Two ways that are nearly as good must be chosen alike on every machine.
      if (c < least - 1e-6) [best, least] = [curve, c];
      if (least < FINE) break search;
    }
  const path: Point3[] = [from.p];
  for (let i = 1; i < segments; i++)
    path.push({ ...at(best, i / segments), y: from.p.y + ((to.p.y - from.p.y) * i) / segments });
  path.push(to.p);
  return path;
}
