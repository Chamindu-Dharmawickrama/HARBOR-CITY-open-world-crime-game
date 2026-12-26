import { add, distance, normalize, perpendicular, scale, sub } from './geometry2d';
import type { PlanarGraph } from './planar-graph';
import type { Junction, RoadChain } from './types';

export interface Point3 {
  x: number;
  y: number;
  z: number;
}

/**
 * Level run at each end of an arched edge. Junctions trim the deck back by up to ~9 m: the arch
 * must not have started there, or the deck begins above the junction surface (a 1.6–2.2 m step).
 */
export const ARCH_FLAT_END = 10;
/** Length over which the deck slope eases in after the level run (no kink at the foot of the ramp). */
export const ARCH_EASE = 12;

/**
 * Rise of an arched deck above the straight line between its end nodes, `d` metres along an edge
 * of length `length`: level for ARCH_FLAT_END, then a parabola whose slope eases in over ARCH_EASE,
 * reaching `arch` at mid-span. Symmetric; continuous height and slope.
 */
export function archRise(arch: number, length: number, d: number): number {
  if (arch <= 0 || length <= 0) return 0;
  const flat = Math.min(ARCH_FLAT_END, length * 0.2);
  const ease = Math.min(ARCH_EASE, length * 0.2);
  const effective = length - 2 * flat - ease;
  if (effective <= 0) return 0;
  const x = Math.min(d, length - d) - flat;
  let e: number;
  if (x <= 0) e = 0;
  else if (x < ease) e = (x * x) / (2 * ease);
  else e = x - ease / 2;
  const u = Math.min(0.5, e / effective);
  return arch * 4 * u * (1 - u);
}

/** Road surface height along edge e at parameter t (bridges follow an arch, level at both ends). */
export function edgeHeight(graph: PlanarGraph, e: number, fromNode: number, t: number): number {
  const edge = graph.edges[e];
  const a = graph.nodes[fromNode] as { x: number; z: number; y: number };
  const b = graph.nodes[graph.other(e, fromNode)] as { x: number; z: number; y: number };
  const base = a.y + (b.y - a.y) * t;
  if (edge.attrs.arch <= 0) return base;
  const length = distance(a, b);
  return base + archRise(edge.attrs.arch, length, t * length);
}

/**
 * Centre line of a chain from its first to last node, trimmed back from junctions, sampled
 * at every node and additionally every `bridgeStep` metres on arched bridge edges.
 */
export function chainCenterline(
  graph: PlanarGraph,
  chain: RoadChain,
  junctionByNode: Map<number, Junction>,
  bridgeStep = 4,
): Point3[] {
  const raw: Point3[] = [];
  for (let i = 0; i < chain.edges.length; i++) {
    const e = chain.edges[i];
    const from = chain.nodes[i];
    const a = graph.nodes[from] as { x: number; z: number; y: number };
    const b = graph.nodes[chain.nodes[i + 1]] as { x: number; z: number; y: number };
    const edge = graph.edges[e];
    const steps = edge.attrs.arch > 0 ? Math.max(2, Math.ceil(distance(a, b) / bridgeStep)) : 1;
    for (let s = i === 0 ? 0 : 1; s <= steps; s++) {
      const t = s / steps;
      raw.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, y: edgeHeight(graph, e, from, t) });
    }
  }
  const startTrim =
    junctionByNode.get(chain.nodes[0])?.trims.find((t) => t.edge === chain.edges[0])?.distance ?? 0;
  const lastEdge = chain.edges[chain.edges.length - 1];
  const endTrim =
    junctionByNode.get(chain.nodes[chain.nodes.length - 1])?.trims.find((t) => t.edge === lastEdge)
      ?.distance ?? 0;
  return trimPolyline3(raw, startTrim, endTrim);
}

/** Corners closer than this to the ends of a line are left out: beside it they would stick out past the end (m). */
const CORNER_BEFORE_END = 1;

/** Removes `start` metres from the beginning and `end` metres from the end (XZ distance). */
export function trimPolyline3(points: Point3[], start: number, end: number): Point3[] {
  const total = polylineLength3(points);
  if (start + end >= total - 0.5) {
    const mid = Math.max(0, Math.min(total, (total + start - end) / 2));
    const p = pointAtDistance(points, mid);
    const q = pointAtDistance(points, Math.min(total, mid + 0.25));
    return [p, q];
  }
  const out: Point3[] = [pointAtDistance(points, start)];
  let acc = 0;
  for (let i = 1; i < points.length; i++) {
    acc += distance(points[i - 1], points[i]);
    if (acc > start + CORNER_BEFORE_END && acc < total - end - CORNER_BEFORE_END) out.push(points[i]);
  }
  out.push(pointAtDistance(points, total - end));
  return out;
}

export function polylineLength3(points: readonly Point3[]): number {
  let len = 0;
  for (let i = 1; i < points.length; i++) len += distance(points[i - 1], points[i]);
  return len;
}

export function pointAtDistance(points: readonly Point3[], d: number): Point3 {
  let acc = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const seg = distance(a, b);
    if (acc + seg >= d) {
      const t = seg < 1e-9 ? 0 : (d - acc) / seg;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
    }
    acc += seg;
  }
  return { ...points[points.length - 1] };
}

/**
 * Offsets a polyline sideways with mitred joints; positive = right of the travel direction.
 * (With +x east and +z south, `perpendicular(dir)` points to the right of travel.)
 */
export function offsetPolyline3(points: readonly Point3[], offset: number): Point3[] {
  const n = points.length;
  return points.map((p, i) => {
    const prev = points[Math.max(0, i - 1)];
    const next = points[Math.min(n - 1, i + 1)];
    let right = perpendicular(normalize(sub(next, prev)));
    if (i > 0 && i < n - 1) {
      const r1 = perpendicular(normalize(sub(p, prev)));
      const r2 = perpendicular(normalize(sub(next, p)));
      const m = normalize(add(r1, r2));
      right = scale(m, 1 / Math.max(0.35, m.x * r1.x + m.z * r1.z));
    }
    return { x: p.x + right.x * offset, y: p.y, z: p.z + right.z * offset };
  });
}
