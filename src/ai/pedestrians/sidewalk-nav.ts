import type { CityLayout, Crosswalk, DistrictId } from '../../world/gen/types';

/** Kinds of places people walk to. */
export type PoiKind = 'shop' | 'park' | 'work' | 'home' | 'dock' | 'nightlife';
export const POI_KINDS: readonly PoiKind[] = ['shop', 'park', 'work', 'home', 'dock', 'nightlife'];

export interface Poi {
  node: number;
  kind: PoiKind;
}

/** District lookup for sidewalk nodes (the terrain model's, injected). */
export type DistrictLookup = (x: number, z: number) => DistrictId | null;

const CELL = 24;
/** Links are not longer than about twice this (m). */
const LINK_REACH = 14;
/** Crossing a road costs this much extra (m) so routes do not zigzag across streets. */
const CROSSING_PENALTY = 10;
/** A point on a sidewalk link's centre line and the travel direction there (unit, x/z). */
export interface LinkPoint {
  x: number;
  y: number;
  z: number;
  dx: number;
  dz: number;
}

export function emptyLinkPoint(): LinkPoint {
  return { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
}

/**
 * The sidewalk graph for pedestrians: node positions, adjacency (crosswalks across internal
 * junction links removed), which links are crosswalks, points of interest by kind, a grid for
 * nearest-node queries, and A* routing (binary heap, bounded expansion).
 *
 * Ring nodes lie every 12 m along each block's sidewalk, so a block corner usually lies between
 * two of them and the straight link cuts it — up to ~4 m across the corner lot and into the corner
 * building. Such links are walked through their corners (`linkLength`, `linkPoint`).
 */
export class SidewalkNav {
  readonly count: number;
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly z: Float32Array;
  readonly links: readonly (readonly number[])[];
  readonly district: readonly (DistrictId | null)[];
  readonly crosswalks: readonly Crosswalk[];
  readonly pois: readonly Poi[];
  readonly poisByKind: ReadonlyMap<PoiKind, readonly number[]>;
  private readonly crossingByLink = new Map<number, number>();
  private readonly grid = new Map<number, number[]>();
  private readonly near: number[] = [];
  // Ring links bent round block corners: corner points in walking order from `bendFrom`.
  private readonly bendByLink = new Map<number, number>();
  private readonly bendFrom: number[] = [];
  private readonly bendStart: number[] = [];
  private readonly bendCount: number[] = [];
  private readonly bendLength: number[] = [];
  private readonly bendX: number[] = [];
  private readonly bendZ: number[] = [];
  /** Which island of connected sidewalks each node is on (nobody walks across the water). */
  private readonly island: Int32Array;
  // A* scratch.
  private readonly g: Float64Array;
  private readonly from: Int32Array;
  private readonly stamp: Uint32Array;
  private readonly closed: Uint32Array;
  private search = 0;
  private readonly heap: number[] = [];
  private readonly heapF: number[] = [];

  constructor(layout: CityLayout, districtAt: DistrictLookup, blockedEdges: ReadonlySet<number> = new Set()) {
    const nodes = layout.sidewalks;
    const n = nodes.length;
    this.count = n;
    this.x = new Float32Array(n);
    this.y = new Float32Array(n);
    this.z = new Float32Array(n);
    const district: (DistrictId | null)[] = [];
    for (const node of nodes) {
      this.x[node.id] = node.x;
      this.y[node.id] = node.y;
      this.z[node.id] = node.z;
      district.push(districtAt(node.x, node.z));
      const key = cellKey(Math.floor(node.x / CELL), Math.floor(node.z / CELL));
      let list = this.grid.get(key);
      if (!list) this.grid.set(key, (list = []));
      list.push(node.id);
    }
    this.district = district;
    this.crosswalks = layout.crosswalks;
    const blocked = new Set<number>();
    for (const c of layout.crosswalks) {
      if (blockedEdges.has(c.edge)) {
        blocked.add(c.a * n + c.b);
        blocked.add(c.b * n + c.a);
        continue;
      }
      this.crossingByLink.set(c.a * n + c.b, c.id);
      this.crossingByLink.set(c.b * n + c.a, c.id);
    }
    this.links = nodes.map((node) => node.links.filter((m) => !blocked.has(node.id * n + m)));
    this.island = this.findIslands();
    this.g = new Float64Array(n);
    this.from = new Int32Array(n);
    this.stamp = new Uint32Array(n);
    this.closed = new Uint32Array(n);
    const { pois, byKind } = this.buildPois(layout);
    this.pois = pois;
    this.poisByKind = byKind;
    this.buildCorners(layout);
  }

  /** There is a way on foot between two nodes. */
  connected(a: number, b: number): boolean {
    return this.island[a] === this.island[b];
  }

  private findIslands(): Int32Array {
    const island = new Int32Array(this.count).fill(-1);
    const open: number[] = [];
    for (let id = 0; id < this.count; id++) {
      if (island[id] >= 0) continue;
      island[id] = id;
      open.push(id);
      for (let node = open.pop(); node !== undefined; node = open.pop())
        for (const m of this.links[node]) {
          if (island[m] >= 0) continue;
          island[m] = id;
          open.push(m);
        }
    }
    return island;
  }

  /** Crosswalk id of the link a → b, or −1. */
  crossing(a: number, b: number): number {
    return this.crossingByLink.get(a * this.count + b) ?? -1;
  }

  /** Ring links bent round a block corner (tests and debug). */
  get bentLinks(): number {
    return this.bendFrom.length;
  }

  /** The first corner on the way from a to b (into `out`), or false when the link is straight. */
  cornerOf(a: number, b: number, out: { x: number; z: number }): boolean {
    const id = this.bendByLink.get(a * this.count + b);
    if (id === undefined) return false;
    const j = this.bendStart[id] + (this.bendFrom[id] === a ? 0 : this.bendCount[id] - 1);
    out.x = this.bendX[j];
    out.z = this.bendZ[j];
    return true;
  }

  /** Walking length of the link a → b (round its corners, if it has any). */
  linkLength(a: number, b: number): number {
    const id = this.bendByLink.get(a * this.count + b);
    return id === undefined ? this.distance(a, b) : this.bendLength[id];
  }

  /** The link somebody at (x, z) stands on, at most `reach` metres from its line (into `out`), or false. */
  linkAt(x: number, z: number, reach: number, out: { a: number; b: number; along: number }): boolean {
    let least = reach * reach;
    out.a = -1;
    this.nodesNear(x, z, LINK_REACH, this.near);
    for (const a of this.near)
      for (const b of this.links[a]) {
        if (this.crossing(a, b) >= 0) continue;
        const dx = this.x[b] - this.x[a];
        const dz = this.z[b] - this.z[a];
        const len = Math.hypot(dx, dz);
        const u = Math.max(
          0,
          Math.min(1, ((x - this.x[a]) * dx + (z - this.z[a]) * dz) / Math.max(1e-6, len * len)),
        );
        const d = (this.x[a] + dx * u - x) ** 2 + (this.z[a] + dz * u - z) ** 2;
        if (d >= least) continue;
        least = d;
        out.a = a;
        out.b = b;
        out.along = u * this.linkLength(a, b);
      }
    return out.a >= 0;
  }

  /**
   * Centre-line point `s` metres along the link a → b (clamped to it) and the travel direction
   * there; the height is linear between the two nodes.
   */
  linkPoint(a: number, b: number, s: number, out: LinkPoint): LinkPoint {
    const x = this.x;
    const z = this.z;
    const id = this.bendByLink.get(a * this.count + b);
    const len = id === undefined ? this.distance(a, b) : this.bendLength[id];
    const u = len > 1e-6 ? Math.max(0, Math.min(1, s / len)) : 0;
    out.y = this.y[a] + (this.y[b] - this.y[a]) * u;
    let along = u * len;
    let fx = x[a];
    let fz = z[a];
    const corners = id === undefined ? 0 : this.bendCount[id];
    const forward = id !== undefined && this.bendFrom[id] === a;
    const start = id === undefined ? 0 : this.bendStart[id];
    for (let i = 0; i <= corners; i++) {
      let tx = x[b];
      let tz = z[b];
      if (i < corners) {
        const j = forward ? start + i : start + corners - 1 - i;
        tx = this.bendX[j];
        tz = this.bendZ[j];
      }
      const dx = tx - fx;
      const dz = tz - fz;
      const segment = Math.sqrt(dx * dx + dz * dz);
      if (segment > 1e-6 && (along <= segment || i === corners)) {
        const k = Math.min(1, along / segment);
        out.dx = dx / segment;
        out.dz = dz / segment;
        out.x = fx + dx * k;
        out.z = fz + dz * k;
        return out;
      }
      along -= segment;
      fx = tx;
      fz = tz;
    }
    out.x = fx;
    out.z = fz;
    return out;
  }

  /** Nearest node to (x, z) within `maxDistance`, or −1. */
  nearest(x: number, z: number, maxDistance: number): number {
    let best = -1;
    let bestD = maxDistance * maxDistance;
    const c0x = Math.floor((x - maxDistance) / CELL);
    const c1x = Math.floor((x + maxDistance) / CELL);
    const c0z = Math.floor((z - maxDistance) / CELL);
    const c1z = Math.floor((z + maxDistance) / CELL);
    for (let cx = c0x; cx <= c1x; cx++) {
      for (let cz = c0z; cz <= c1z; cz++) {
        const list = this.grid.get(cellKey(cx, cz));
        if (!list) continue;
        for (const id of list) {
          if (this.links[id].length === 0) continue;
          const d = (this.x[id] - x) ** 2 + (this.z[id] - z) ** 2;
          if (d < bestD) {
            bestD = d;
            best = id;
          }
        }
      }
    }
    return best;
  }

  /** Nodes within `radius` of (x, z) (into `out`). */
  nodesNear(x: number, z: number, radius: number, out: number[]): number[] {
    out.length = 0;
    const r2 = radius * radius;
    for (let cx = Math.floor((x - radius) / CELL); cx <= Math.floor((x + radius) / CELL); cx++) {
      for (let cz = Math.floor((z - radius) / CELL); cz <= Math.floor((z + radius) / CELL); cz++) {
        const list = this.grid.get(cellKey(cx, cz));
        if (!list) continue;
        for (const id of list) {
          if (this.links[id].length > 0 && (this.x[id] - x) ** 2 + (this.z[id] - z) ** 2 <= r2) out.push(id);
        }
      }
    }
    return out;
  }

  distance(a: number, b: number): number {
    return Math.sqrt((this.x[a] - this.x[b]) ** 2 + (this.z[a] - this.z[b]) ** 2);
  }

  /**
   * A* from `start` to `goal`; writes the node sequence (start … goal) into `out`. Returns false
   * when no route is found within `maxExpand` expansions.
   */
  findPath(start: number, goal: number, out: number[], maxExpand = 6000): boolean {
    out.length = 0;
    if (start < 0 || goal < 0) return false;
    if (start === goal) {
      out.push(start);
      return true;
    }
    const s = ++this.search;
    const heap = this.heap;
    const heapF = this.heapF;
    heap.length = 0;
    heapF.length = 0;
    this.g[start] = 0;
    this.from[start] = -1;
    this.stamp[start] = s;
    this.push(start, this.distance(start, goal));
    let expanded = 0;
    while (heap.length > 0) {
      const node = this.pop();
      if (this.closed[node] === s) continue;
      this.closed[node] = s;
      if (node === goal) {
        for (let k = goal; k >= 0; k = this.from[k]) out.push(k);
        out.reverse();
        return true;
      }
      if (++expanded > maxExpand) return false;
      for (const m of this.links[node]) {
        if (this.closed[m] === s) continue;
        const cost =
          this.g[node] + this.distance(node, m) + (this.crossing(node, m) >= 0 ? CROSSING_PENALTY : 0);
        if (this.stamp[m] === s && cost >= this.g[m]) continue;
        this.stamp[m] = s;
        this.g[m] = cost;
        this.from[m] = node;
        this.push(m, cost + this.distance(m, goal));
      }
    }
    return false;
  }

  private push(node: number, f: number): void {
    const heap = this.heap;
    const fs = this.heapF;
    let i = heap.length;
    heap.push(node);
    fs.push(f);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (fs[parent] <= f) break;
      heap[i] = heap[parent];
      fs[i] = fs[parent];
      i = parent;
    }
    heap[i] = node;
    fs[i] = f;
  }

  private pop(): number {
    const heap = this.heap;
    const fs = this.heapF;
    const top = heap[0];
    const lastNode = heap.pop() as number;
    const lastF = fs.pop() as number;
    if (heap.length > 0) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        let mf = lastF;
        if (l < heap.length && fs[l] < mf) {
          m = l;
          mf = fs[l];
        }
        if (r < heap.length && fs[r] < mf) m = r;
        if (m === i) break;
        heap[i] = heap[m];
        fs[i] = fs[m];
        i = m;
      }
      heap[i] = lastNode;
      fs[i] = lastF;
    }
    return top;
  }

  /** Ring links with corners between their nodes (`SidewalkNode.corners`, toward `links[0]`). */
  private buildCorners(layout: CityLayout): void {
    const n = this.count;
    for (const node of layout.sidewalks) {
      const corners = node.corners;
      const to = node.links[0];
      if (corners.length === 0 || to === undefined) continue;
      const id = this.bendFrom.length;
      this.bendFrom.push(node.id);
      this.bendStart.push(this.bendX.length);
      this.bendCount.push(corners.length);
      let length = 0;
      let px = node.x;
      let pz = node.z;
      for (const c of corners) {
        this.bendX.push(c.x);
        this.bendZ.push(c.z);
        length += Math.sqrt((c.x - px) ** 2 + (c.z - pz) ** 2);
        px = c.x;
        pz = c.z;
      }
      length += Math.sqrt((this.x[to] - px) ** 2 + (this.z[to] - pz) ** 2);
      this.bendLength.push(length);
      this.bendByLink.set(node.id * n + to, id);
      this.bendByLink.set(to * n + node.id, id);
    }
  }

  private buildPois(layout: CityLayout): { pois: Poi[]; byKind: Map<PoiKind, number[]> } {
    const pois: Poi[] = [];
    const seen = new Set<string>();
    const add = (x: number, z: number, kind: PoiKind): void => {
      const node = this.nearest(x, z, 40);
      if (node < 0) return;
      const key = `${node}:${kind}`;
      if (seen.has(key)) return;
      seen.add(key);
      pois.push({ node, kind });
    };
    for (const b of layout.buildings) {
      const meridian = b.district === 'meridian';
      if (b.sign >= 0) {
        add(b.center.x, b.center.z, 'shop');
        if (meridian) add(b.center.x, b.center.z, 'nightlife');
      }
      if (b.style === 'house') add(b.center.x, b.center.z, 'home');
      else if (b.district === 'gantry' && b.style === 'industrial') add(b.center.x, b.center.z, 'dock');
      else if (b.height > 24 || b.style === 'office' || b.style === 'glass')
        add(b.center.x, b.center.z, 'work');
      else if (b.style === 'brick' && b.district !== 'gantry') add(b.center.x, b.center.z, 'home');
    }
    for (const block of layout.blocks) {
      if (block.use === 'lots') continue;
      let cx = 0;
      let cz = 0;
      for (const p of block.curb) {
        cx += p.x;
        cz += p.z;
      }
      cx /= block.curb.length;
      cz /= block.curb.length;
      add(cx, cz, 'park');
      if (block.use === 'plaza' && block.district === 'meridian') add(cx, cz, 'nightlife');
    }
    for (const lot of layout.lots) {
      if (lot.use !== 'yard') continue;
      const p = lot.polygon[0];
      if (p) add(p.x, p.z, 'dock');
    }
    const byKind = new Map<PoiKind, number[]>(POI_KINDS.map((k) => [k, []]));
    pois.forEach((p, i) => byKind.get(p.kind)?.push(i));
    return { pois, byKind };
  }
}

function cellKey(cx: number, cz: number): number {
  return (cx + 4096) * 8192 + (cz + 4096);
}
