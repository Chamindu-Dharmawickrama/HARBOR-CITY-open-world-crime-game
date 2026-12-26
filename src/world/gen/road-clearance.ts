import { hypot, pointInPolygon, pointSegmentDistance, type Vec2 } from './geometry2d';
import type { TerrainModel } from './islands';
import type { BuildingSpec, Lane, LaneNode, PropSpec, PropType } from './types';

export const ROAD_CLEARANCE = {
  /** Street furniture keeps this far from the middle of a lane: half a truck and a little air (m). */
  gap: 1.7,
  /** Beyond this height difference the lane passes above or below (m). */
  level: 3,
  /** New places are tried on rings this far apart, up to `reach` (m), in this many directions. */
  ring: 0.5,
  reach: 9,
  directions: 16,
} as const;

/** What stands along the streets. */
const FURNITURE: ReadonlySet<PropType> = new Set<PropType>([
  'lamp',
  'trafficLight',
  'hydrant',
  'bin',
  'bench',
  'bollard',
  'tree',
]);
const CELL = 8;
const cellOf = (v: number): number => Math.floor(v / CELL);

/** Pieces of all lanes, found by place. */
class LanePieces {
  private readonly cells = new Map<string, [LaneNode, LaneNode][]>();

  constructor(lanes: readonly Lane[], nodes: readonly LaneNode[]) {
    const { gap } = ROAD_CLEARANCE;
    for (const lane of lanes)
      for (let i = 1; i < lane.points.length; i++) {
        const a = nodes[lane.points[i - 1]];
        const b = nodes[lane.points[i]];
        for (let x = cellOf(Math.min(a.x, b.x) - gap); x <= cellOf(Math.max(a.x, b.x) + gap); x++)
          for (let z = cellOf(Math.min(a.z, b.z) - gap); z <= cellOf(Math.max(a.z, b.z) + gap); z++) {
            const key = `${x},${z}`;
            const list = this.cells.get(key);
            if (list) list.push([a, b]);
            else this.cells.set(key, [[a, b]]);
          }
      }
  }

  /** Is a lane closer than the gap to this place? */
  near(p: Vec2, y: number): boolean {
    for (const [a, b] of this.cells.get(`${cellOf(p.x)},${cellOf(p.z)}`) ?? []) {
      const { distance, t } = pointSegmentDistance(p, a, b);
      if (distance < ROAD_CLEARANCE.gap && Math.abs(a.y + (b.y - a.y) * t - y) < ROAD_CLEARANCE.level)
        return true;
    }
    return false;
  }
}

/**
 * Junctions close to each other reach into each other, and what one of them puts at its kerb can stand in the
 * way of a car that crosses the other. Such furniture moves aside, to the nearest place that is clear of all
 * lanes and buildings. The list stays in order: signals and saved games refer to props by number.
 */
export function clearLanes(
  props: PropSpec[],
  lanes: readonly Lane[],
  laneNodes: readonly LaneNode[],
  buildings: readonly BuildingSpec[],
  terrain: TerrainModel,
): void {
  const pieces = new LanePieces(lanes, laneNodes);
  const { ring, reach, directions } = ROAD_CLEARANCE;
  props.forEach((prop, i) => {
    if (!FURNITURE.has(prop.type) || !pieces.near(prop, prop.y)) return;
    const around = buildings.filter((b) =>
      b.tiers[0].footprint.some((c) => hypot(c.x - prop.x, c.z - prop.z) < 80),
    );
    const above = prop.y - terrain.heightAt(prop.x, prop.z);
    for (let r = ring; r <= reach; r += ring)
      for (let k = 0; k < directions; k++) {
        const angle = (k / directions) * Math.PI * 2;
        const p = { x: prop.x + Math.sin(angle) * r, z: prop.z + Math.cos(angle) * r };
        const y = terrain.heightAt(p.x, p.z) + above;
        if (pieces.near(p, y) || around.some((b) => pointInPolygon(p, b.tiers[0].footprint))) continue;
        props[i] = { ...prop, ...p, y };
        return;
      }
  });
}
