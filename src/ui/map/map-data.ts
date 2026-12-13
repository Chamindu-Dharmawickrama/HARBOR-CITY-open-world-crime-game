import type { CityLayout, RoadClass } from '../../world/gen/types';

/** A polygon as packed x, z pairs. */
export type MapPolygon = Float32Array;

export interface MapRoad {
  readonly ax: number;
  readonly az: number;
  readonly bx: number;
  readonly bz: number;
  readonly width: number;
  readonly cls: RoadClass;
}

export interface MapLabel {
  readonly text: string;
  readonly x: number;
  readonly z: number;
}

/** What the map shows of the city: land, blocks, parks, buildings, piers, roads and labels. */
export interface MapData {
  readonly bounds: {
    readonly minX: number;
    readonly minZ: number;
    readonly maxX: number;
    readonly maxZ: number;
  };
  readonly land: readonly MapPolygon[];
  readonly blocks: readonly MapPolygon[];
  readonly parks: readonly MapPolygon[];
  readonly buildings: readonly MapPolygon[];
  readonly piers: readonly MapPolygon[];
  readonly roads: readonly MapRoad[];
  readonly labels: readonly MapLabel[];
}

function pack(points: readonly { x: number; z: number }[]): MapPolygon {
  const out = new Float32Array(points.length * 2);
  points.forEach((p, i) => {
    out[i * 2] = p.x;
    out[i * 2 + 1] = p.z;
  });
  return out;
}

/** The map's view of a generated city (built once at load). */
export function buildMapData(
  layout: CityLayout,
  bounds: MapData['bounds'],
  labels: readonly MapLabel[],
): MapData {
  const roads: MapRoad[] = [];
  for (const e of layout.edges) {
    const a = layout.nodes[e.a];
    const b = layout.nodes[e.b];
    if (!a || !b) continue;
    roads.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z, width: e.width, cls: e.cls });
  }
  const parkLots = layout.lots.filter((l) => l.use === 'park').map((l) => pack(l.polygon));
  return {
    bounds,
    land: layout.islands.map((i) => pack(i.coast)),
    blocks: layout.blocks.filter((b) => b.use !== 'park').map((b) => pack(b.curb)),
    parks: [...layout.blocks.filter((b) => b.use === 'park').map((b) => pack(b.curb)), ...parkLots],
    buildings: layout.buildings
      .map((b) => b.tiers[0]?.footprint)
      .filter((f): f is NonNullable<typeof f> => f !== undefined && f.length >= 3)
      .map(pack),
    piers: layout.piers.map((p) => pack(p.polygon)),
    roads,
    labels,
  };
}
