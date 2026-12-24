import { bounds, pointInPolygon, pointSegmentDistance, type Bounds2, type Vec2 } from '../gen/geometry2d';
import type { TerrainModel } from '../gen/islands';
import { edgeHeight } from '../gen/centerline';
import type { JunctionSurface } from '../gen/junction-surface';
import type { GraphEdge, PlanarGraph } from '../gen/planar-graph';
import {
  GroundSurface,
  type CityLayout,
  type DistrictId,
  type GroundSurfaceName,
  type LandUse,
} from '../gen/types';

const CELL = 32;
/** The terrain is sunk a little beyond the edges of a road (m). */
export const ROAD_MARGIN = 0.6;

/** Bridges and the tunnel: roads that do not lie on the ground. */
const isCrossing = ({ isolated, attrs }: GraphEdge): boolean => isolated || attrs.cls === 'bridge';

interface Indexed {
  id: number;
  b: Bounds2;
}

class Grid {
  private readonly cells = new Map<number, Indexed[]>();
  add(id: number, b: Bounds2): void {
    for (let cx = Math.floor(b.minX / CELL); cx <= Math.floor(b.maxX / CELL); cx++) {
      for (let cz = Math.floor(b.minZ / CELL); cz <= Math.floor(b.maxZ / CELL); cz++) {
        const key = (cx + 0x8000) * 0x10000 + (cz + 0x8000);
        let list = this.cells.get(key);
        if (!list) this.cells.set(key, (list = []));
        list.push({ id, b });
      }
    }
  }
  at(x: number, z: number): readonly Indexed[] {
    return this.cells.get((Math.floor(x / CELL) + 0x8000) * 0x10000 + (Math.floor(z / CELL) + 0x8000)) ?? [];
  }
}

const LOT_SURFACE: Partial<Record<LandUse, GroundSurfaceName>> = {
  parking: 'lot',
  yard: 'gravel',
  house: 'grass',
  park: 'grass',
  plaza: 'plaza',
};

const VERGE_SURFACE: Record<DistrictId, GroundSurfaceName> = {
  meridian: 'plaza',
  gantry: 'concrete',
  linden: 'grass',
};

/** What lies between the lots of a block. */
export const BLOCK_SURFACE: Record<DistrictId, GroundSurfaceName> = {
  meridian: 'plaza',
  gantry: 'gravel',
  linden: 'grass',
};

export interface GroundSample {
  /** Height offset relative to the natural terrain height. */
  offset: number;
  surface: number;
}

/** Width of the sidewalk along roads that no block borders (waterfront, spurs, approaches) (m). */
export const VERGE_WIDTH = 3.5;
/** Width of the walkways of the bridges (m). */
export const WALKWAY = 1.4;
/** Someone stands on a deck this far above or below it (kerbs, steps, a body lying there) (m). */
const ON_DECK = 1.5;
/** Ground this far above or below a deck has nothing to do with it (m). */
const CLEAR_OF_DECK = 4;
/** On the edge of a road one stands on the kerb (m). */
const KERB = 0.1;
/** Someone this far above the ground stands on something else: a roof, a container (m). */
const OFF_GROUND = 2;

/** Height offsets applied to terrain vertices so roads/sidewalks never z-fight with it. */
export const ROAD_SINK = 0.12;
export const BLOCK_RAISE = 0.13;

/**
 * Answers "what is on the ground here?" for terrain vertices: road corridor (sunk under the
 * road mesh), sidewalk ring (covered by the sidewalk mesh), block interior (raised to just
 * under sidewalk level, with the lot's surface), or open verge.
 */
export class SurfaceIndex {
  private readonly roads = new Grid();
  private readonly junctions = new Grid();
  private readonly blocks = new Grid();
  private readonly lots = new Grid();
  private readonly crossings = new Grid();
  private readonly segments: { a: Vec2; b: Vec2; half: number; edge: number }[] = [];

  constructor(
    private readonly layout: CityLayout,
    private readonly graph: PlanarGraph,
  ) {
    graph.edges.forEach((edge: GraphEdge, e) => {
      const a = graph.nodes[edge.a] as Vec2;
      const b = graph.nodes[edge.b] as Vec2;
      const half = edge.attrs.width / 2;
      const around = (reach: number): Bounds2 => ({
        minX: Math.min(a.x, b.x) - reach,
        minZ: Math.min(a.z, b.z) - reach,
        maxX: Math.max(a.x, b.x) + reach,
        maxZ: Math.max(a.z, b.z) + reach,
      });
      if (isCrossing(edge)) this.crossings.add(e, around(half + WALKWAY));
      else {
        this.roads.add(this.segments.length, around(half + VERGE_WIDTH));
        this.segments.push({ a, b, half, edge: e });
      }
    });
    layout.junctions.forEach((j, i) => this.junctions.add(i, bounds(j.polygon)));
    layout.blocks.forEach((block, i) => this.blocks.add(i, bounds(block.curb)));
    layout.lots.forEach((lot, i) => this.lots.add(i, bounds(lot.polygon)));
  }

  inRoad(x: number, z: number): boolean {
    const p = { x, z };
    for (const item of this.roads.at(x, z)) {
      const s = this.segments[item.id];
      if (pointSegmentDistance(p, s.a, s.b).distance <= s.half + ROAD_MARGIN) return true;
    }
    return this.inJunction(p);
  }

  /**
   * Height of the lowest road or junction within `reach` of (x, z), Infinity without one. Roads lie level from side
   * to side: on a hillside the ground beside them is higher than they are.
   */
  roadLevel(x: number, z: number, reach: number, junctions: ReadonlyMap<number, JunctionSurface>): number {
    const p = { x, z };
    let level = Infinity;
    for (const { id } of this.roads.at(x, z)) {
      const s = this.segments[id];
      const { distance, t } = pointSegmentDistance(p, s.a, s.b);
      if (distance <= s.half + reach)
        level = Math.min(level, edgeHeight(this.graph, s.edge, this.graph.edges[s.edge].a, t));
    }
    for (const { id } of this.junctions.at(x, z)) {
      const j = this.layout.junctions[id];
      if (pointInPolygon(p, j.polygon))
        level = Math.min(level, junctions.get(j.node)?.heightAt(x, z) ?? Infinity);
    }
    return level;
  }

  /** On a carriageway at height y: a road, a junction, or the ramp of a bridge or tunnel. */
  onRoad(x: number, y: number, z: number): boolean {
    if (this.inRoad(x, z)) return true;
    const p = { x, z };
    return this.crossings.at(x, z).some(({ id }) => {
      const { a, b, attrs } = this.graph.edges[id];
      const { distance, t } = pointSegmentDistance(p, this.graph.nodes[a], this.graph.nodes[b]);
      return (
        distance <= attrs.width / 2 + ROAD_MARGIN &&
        Math.abs(y - edgeHeight(this.graph, id, a, t)) < CLEAR_OF_DECK
      );
    });
  }

  private inJunction(p: Vec2): boolean {
    return this.junctions.at(p.x, p.z).some(({ id }) => pointInPolygon(p, this.layout.junctions[id].polygon));
  }

  /**
   * What someone at (x, y, z) has under their feet (a GroundSurface; −1: open water). Unlike `sample`, from
   * which the terrain is made, it knows roads, bridges, the tunnel and what lies above the ground.
   */
  underfoot(x: number, y: number, z: number, terrain: TerrainModel): number {
    const p = { x, z };
    for (const { id } of this.crossings.at(x, z)) {
      const { a, b, attrs } = this.graph.edges[id];
      const { distance, t } = pointSegmentDistance(p, this.graph.nodes[a], this.graph.nodes[b]);
      const beside = distance - attrs.width / 2;
      if (beside > WALKWAY || Math.abs(y - edgeHeight(this.graph, id, a, t)) > ON_DECK) continue;
      return attrs.cls === 'bridge' && beside > 0 ? GroundSurface.sidewalk : GroundSurface.asphalt;
    }
    const district = terrain.districtAt(x, z);
    if (!district) return -1;
    if (y > terrain.heightAt(x, z) + OFF_GROUND) return GroundSurface.concrete;
    // Roads first: a dead end or a ramp runs through the middle of a block.
    let beside = Infinity;
    for (const { id } of this.roads.at(x, z)) {
      const { a, b, half } = this.segments[id];
      beside = Math.min(beside, pointSegmentDistance(p, a, b).distance - half);
    }
    if (beside < -KERB) return GroundSurface.asphalt;
    const { offset, surface } = this.sample(x, z, district);
    if (offset > 0 || surface === GroundSurface.sidewalk) return surface;
    if (this.inJunction(p)) return GroundSurface.asphalt;
    return beside <= VERGE_WIDTH ? GroundSurface.sidewalk : surface;
  }

  sample(x: number, z: number, district: DistrictId): GroundSample {
    const p = { x, z };
    for (const item of this.blocks.at(x, z)) {
      const { b } = item;
      if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) continue;
      const block = this.layout.blocks[item.id];
      if (!block || !pointInPolygon(p, block.curb)) continue;
      if (!pointInPolygon(p, block.inner)) return { offset: 0, surface: GroundSurface.sidewalk };
      // A road that ends inside the block: the ground lies under it, not over it.
      if (this.inRoad(x, z))
        return { offset: -ROAD_SINK, surface: GroundSurface[this.lotSurface(p, district)] };
      if (block.use === 'park') return { offset: BLOCK_RAISE, surface: GroundSurface.grass };
      if (block.use === 'plaza') return { offset: BLOCK_RAISE, surface: GroundSurface.plaza };
      return { offset: BLOCK_RAISE, surface: GroundSurface[this.lotSurface(p, district)] };
    }
    // Terrain under a road is sunk out of sight but keeps the verge surface: the road ribbons
    // alone define road edges, so they stay crisp regardless of terrain resolution.
    const verge = GroundSurface[VERGE_SURFACE[district]];
    if (this.inRoad(x, z)) return { offset: -ROAD_SINK, surface: verge };
    return { offset: 0, surface: verge };
  }

  private lotSurface(p: Vec2, district: DistrictId): GroundSurfaceName {
    for (const item of this.lots.at(p.x, p.z)) {
      const lot = this.layout.lots[item.id];
      if (!lot || !pointInPolygon(p, lot.polygon)) continue;
      const surface = LOT_SURFACE[lot.use];
      if (surface) return surface;
      break;
    }
    return BLOCK_SURFACE[district];
  }
}
