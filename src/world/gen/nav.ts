import { SpatialHash2D } from '../../core/spatial-hash';
import {
  add,
  cross,
  distance,
  dot,
  insetPolygon,
  normalize,
  perpendicular,
  resamplePolyline,
  scale,
  sub,
  type Vec2,
} from './geometry2d';
import { chainCenterline, offsetPolyline3, type Point3 } from './centerline';
import type { TerrainModel } from './islands';
import { junctionPath } from './junction-path';
import { junctionSurfaces, roadEnds } from './junction-surface';
import type { PlanarGraph } from './planar-graph';
import { SIDEWALK_HEIGHT } from './props';
import { laneWidthFor } from './road-profile';
import type { Block, Crosswalk, Junction, Lane, LaneNode, RoadChain, SidewalkNode } from './types';

export interface LaneGraphResult {
  lanes: Lane[];
  laneNodes: LaneNode[];
}

interface ApproachLanes {
  chain: number;
  /** Lanes arriving at the junction, index 0 = innermost. */
  incoming: number[];
  /** Lanes leaving the junction, index 0 = innermost. */
  outgoing: number[];
  /** Direction pointing away from the junction along this chain. */
  dir: Vec2;
  phase: number;
}

export function buildLaneGraph(
  graph: PlanarGraph,
  chains: readonly RoadChain[],
  junctions: readonly Junction[],
): LaneGraphResult {
  const lanes: Lane[] = [];
  const laneNodes: LaneNode[] = [];
  const junctionByNode = new Map(junctions.map((j) => [j.node, j]));
  const centerlines = chains.map((chain) => chainCenterline(graph, chain, junctionByNode));
  const surfaces = junctionSurfaces(graph.nodes, roadEnds(junctionByNode.keys(), chains, centerlines));
  const endpoints = new Map<number, ApproachLanes[]>();

  const addNode = (p: Point3): number => {
    laneNodes.push({ id: laneNodes.length, x: p.x, y: p.y, z: p.z });
    return laneNodes.length - 1;
  };
  const addLane = (
    points: Point3[],
    edge: number,
    index: number,
    speed: number,
    junction: number,
    isConnector: boolean,
    signalGroup = -1,
    chain = -1,
    dir = 0,
    offset = 0,
    width = 3,
  ): number => {
    const id = lanes.length;
    lanes.push({
      id,
      points: points.map(addNode),
      edge,
      index,
      speedLimit: speed,
      next: [],
      junction,
      signalGroup,
      isConnector,
      chain,
      dir,
      inner: -1,
      outer: -1,
      offset,
      width,
    });
    return id;
  };
  const register = (node: number, approach: ApproachLanes): void => {
    let list = endpoints.get(node);
    if (!list) endpoints.set(node, (list = []));
    list.push(approach);
  };

  for (const [ci, chain] of chains.entries()) {
    const center = centerlines[ci];
    if (center.length < 2) continue;
    const lanesPerDir = Math.max(1, chain.lanesPerDirection);
    // Curb-parking streets keep their parking strips clear of the traffic lanes.
    const laneWidth = laneWidthFor(chain.cls, chain.width, lanesPerDir);
    const speed = graph.edges[chain.edges[0]].attrs.speedLimit;
    const firstNode = chain.nodes[0];
    const lastNode = chain.nodes[chain.nodes.length - 1];
    const forward: number[] = [];
    const backward: number[] = [];
    const reversed = [...center].reverse();
    for (let i = 0; i < lanesPerDir; i++) {
      const off = (i + 0.5) * laneWidth;
      const e = chain.edges[0];
      forward.push(
        addLane(offsetPolyline3(center, off), e, i, speed, lastNode, false, -1, chain.id, 1, off, laneWidth),
      );
      backward.push(
        addLane(
          offsetPolyline3(reversed, off),
          e,
          i,
          speed,
          firstNode,
          false,
          -1,
          chain.id,
          -1,
          off,
          laneWidth,
        ),
      );
    }
    for (const side of [forward, backward]) {
      for (let i = 0; i < side.length; i++) {
        lanes[side[i]].inner = i > 0 ? side[i - 1] : -1;
        lanes[side[i]].outer = i < side.length - 1 ? side[i + 1] : -1;
      }
    }
    const startDir = normalize(sub(center[1], center[0]));
    const endDir = normalize(sub(center[center.length - 2], center[center.length - 1]));
    register(firstNode, { chain: chain.id, incoming: backward, outgoing: forward, dir: startDir, phase: 0 });
    register(lastNode, { chain: chain.id, incoming: forward, outgoing: backward, dir: endDir, phase: 0 });
  }

  const stubs = new Set(
    chains.filter((_, i) => polylineLength(centerlines[i]) < STUB_LENGTH).map((c) => c.id),
  );
  for (const [node, approaches] of endpoints) {
    const junction = junctionByNode.get(node);
    const surface = surfaces.get(node);
    if (approaches.length === 1) {
      const a = approaches[0];
      // Dead end: every incoming lane turns around into the outgoing lane with the same index.
      for (let i = 0; i < a.incoming.length; i++) {
        const from = lanes[a.incoming[i]];
        const to = lanes[a.outgoing[Math.min(i, a.outgoing.length - 1)]];
        const p0 = laneNodes[from.points[from.points.length - 1]] as Point3;
        const p2 = laneNodes[to.points[0]] as Point3;
        const ahead = scale(a.dir, -Math.max(4, distance(p0, p2)));
        const control = { ...add(scale(add(p0, p2), 0.5), ahead), y: (p0.y + p2.y) / 2 };
        const id = addLane(bezier(p0, control, p2, 6), from.edge, i, 5, node, true);
        from.next.push(id);
        lanes[id].next.push(to.id);
      }
      continue;
    }
    if (junction?.signalized) assignPhases(approaches);
    for (const a of approaches) {
      const inDir = scale(a.dir, -1);
      for (const { b, straight, pairs } of waysOn(a, approaches)) {
        for (const [ia, ib] of pairs) {
          const from = lanes[a.incoming[ia]];
          const to = lanes[b.outgoing[ib]];
          if (!junction) {
            from.next.push(to.id);
            continue;
          }
          const p0 = laneNodes[from.points[from.points.length - 1]] as Point3;
          const p2 = laneNodes[to.points[0]] as Point3;
          const path = junctionPath(
            { p: p0, dir: inDir, stub: stubs.has(a.chain) },
            { p: p2, dir: b.dir, stub: stubs.has(b.chain) },
            junction.polygon,
            straight ? 4 : 8,
          );
          if (surface) for (const p of path.slice(1, -1)) p.y = surface.heightAt(p.x, p.z);
          const id = addLane(
            path,
            from.edge,
            ia,
            straight ? from.speedLimit : 7,
            node,
            true,
            junction.signalized ? a.phase : -1,
          );
          from.next.push(id);
          lanes[id].next.push(to.id);
        }
      }
    }
  }
  return { lanes, laneNodes };
}

/** Hairpins: closed where the road has another way on, since hardly any car gets round in one go (rad). */
const SHARP_TURN = 2.1;
/** Beyond this it would be a turn back (rad). */
const TURN_BACK = 2.8;

interface WayOn {
  b: ApproachLanes;
  /** Positive: to the right. */
  turn: number;
  straight: boolean;
  /** Which lane leads into which, both counted from the centre line. */
  pairs: [number, number][];
}

/** Where the lanes of the approach `a` lead: every one of them somewhere, if there is any way on. */
function waysOn(a: ApproachLanes, approaches: readonly ApproachLanes[]): WayOn[] {
  const inDir = scale(a.dir, -1);
  const last = a.incoming.length - 1;
  const all: WayOn[] = [];
  for (const b of approaches) {
    if (a === b) continue;
    const turn = Math.atan2(cross(inDir, b.dir), dot(inDir, b.dir));
    if (Math.abs(turn) > TURN_BACK) continue;
    const straight = Math.abs(turn) < 0.6;
    const side = b.outgoing.length - 1;
    const pairs: [number, number][] = straight
      ? a.incoming.map((_, i) => [i, Math.min(i, side)])
      : [turn > 0 ? [last, side] : [0, 0]];
    all.push({ b, turn, straight, pairs });
  }
  const gentle = all.filter((w) => Math.abs(w.turn) < SHARP_TURN);
  const ways = gentle.length > 0 ? gentle : all;
  if (ways.length === 0) return ways;
  const easiest = ways.reduce((m, w) => (Math.abs(w.turn) < Math.abs(m.turn) ? w : m));
  for (let i = 0; i <= last; i++)
    if (!ways.some((w) => w.pairs.some(([from]) => from === i)))
      easiest.pairs.push([i, Math.min(i, easiest.b.outgoing.length - 1)]);
  return ways;
}

/** Between junctions that reach into each other `trimPolyline3` leaves a stub of 0.25 m of the road (m). */
const STUB_LENGTH = 0.4;

const polylineLength = (line: readonly Vec2[]): number =>
  line.reduce((sum, p, i) => (i > 0 ? sum + distance(line[i - 1], p) : 0), 0);

function assignPhases(approaches: ApproachLanes[]): void {
  const ref = approaches[0];
  for (const a of approaches) {
    const cos = Math.abs(a.dir.x * ref.dir.x + a.dir.z * ref.dir.z);
    a.phase = cos > 0.7 ? 0 : 1;
  }
}

function bezier(p0: Point3, c: Point3, p2: Point3, segments: number): Point3[] {
  const out: Point3[] = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const u = 1 - t;
    out.push({
      x: u * u * p0.x + 2 * u * t * c.x + t * t * p2.x,
      y: u * u * p0.y + 2 * u * t * c.y + t * t * p2.y,
      z: u * u * p0.z + 2 * u * t * c.z + t * t * p2.z,
    });
  }
  return out;
}

export interface SidewalkGraphResult {
  nodes: SidewalkNode[];
  crosswalks: Crosswalk[];
}

/** Ring nodes are this far apart along each block's sidewalk centre line (m). */
const RING_SPACING = 12;

/**
 * Vertices of the closed ring `path` between its samples, which `resamplePolyline` places every
 * `spacing` metres from path[0]: `corners[i]` lies on the way from sample i to sample i + 1 (the
 * last wraps round to sample 0). A vertex within 5 cm of a sample is that sample, not a corner.
 */
export function ringCorners(path: readonly Vec2[], count: number, spacing: number): Vec2[][] {
  const corners: Vec2[][] = [];
  for (let i = 0; i < count; i++) corners.push([]);
  let arc = 0;
  for (let i = 1; i < path.length; i++) {
    arc += distance(path[i - 1], path[i]);
    const k = Math.floor(arc / spacing);
    const off = arc - k * spacing;
    // Only kept samples count (the generator drops a last one within a quarter spacing of path[0]).
    if ((k < count && off < 0.05) || (k + 1 < count && spacing - off < 0.05)) continue;
    corners[Math.min(k, count - 1)].push(path[i]);
  }
  return corners;
}

/** Sidewalk rings around every block plus crosswalk links across each junction approach. */
export function buildSidewalkGraph(
  graph: PlanarGraph,
  blocks: readonly Block[],
  junctions: readonly Junction[],
  terrain: TerrainModel,
): SidewalkGraphResult {
  const nodes: SidewalkNode[] = [];
  const crosswalks: Crosswalk[] = [];
  for (const block of blocks) {
    const sidewalk = terrain.district(block.district).sidewalkWidth;
    const path = insetPolygon(block.curb, sidewalk / 2) ?? block.curb;
    const ring = resamplePolyline([...path, path[0]], RING_SPACING).slice(0, -1);
    if (ring.length < 3) continue;
    const corners = ringCorners(path, ring.length, RING_SPACING);
    const first = nodes.length;
    ring.forEach((p, i) => {
      nodes.push({
        id: first + i,
        x: p.x,
        y: terrain.heightAt(p.x, p.z) + SIDEWALK_HEIGHT,
        z: p.z,
        links: [first + ((i + 1) % ring.length), first + ((i - 1 + ring.length) % ring.length)],
        crossingJunction: -1,
        corners: corners[i],
      });
    });
  }
  const hash = new SpatialHash2D(16, Math.max(1, nodes.length));
  for (const n of nodes) hash.insertPoint(n.id, n.x, n.z);
  const found: number[] = [];
  const nearest = (p: Vec2, maxD: number): number => {
    hash.queryRadius(p.x, p.z, maxD, found);
    let best = -1;
    let bestD = maxD;
    for (const id of found) {
      const d = distance(nodes[id], p);
      if (d < bestD) {
        bestD = d;
        best = id;
      }
    }
    return best;
  };
  for (const junction of junctions) {
    const center = graph.nodes[junction.node] as Vec2;
    for (const trim of junction.trims) {
      const edge = graph.edges[trim.edge];
      if (edge.isolated || edge.attrs.cls === 'bridge') continue;
      const other = graph.nodes[graph.other(trim.edge, junction.node)] as Vec2;
      const d = normalize(sub(other, center));
      const c = add(center, scale(d, trim.distance + 2.5));
      const side = perpendicular(d);
      const reach = edge.attrs.width / 2 + 2;
      const l = nearest(add(c, scale(side, reach)), 7);
      const r = nearest(sub(c, scale(side, reach)), 7);
      if (l < 0 || r < 0 || l === r) continue;
      const nl = nodes[l];
      const nr = nodes[r];
      if (nl.links.includes(r)) continue;
      nl.links.push(r);
      nr.links.push(l);
      crosswalks.push({
        id: crosswalks.length,
        a: l,
        b: r,
        junction: junction.node,
        edge: trim.edge,
        signalized: junction.signalized,
      });
      if (junction.signalized) {
        nl.crossingJunction = junction.node;
        nr.crossingJunction = junction.node;
      }
    }
  }
  return { nodes, crosswalks };
}
