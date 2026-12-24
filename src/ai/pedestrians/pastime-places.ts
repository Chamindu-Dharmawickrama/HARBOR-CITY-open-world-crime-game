import { SpatialHash2D } from '../../core/spatial-hash';
import { perpendicular } from '../../world/gen/geometry2d';
import type { CityLayout } from '../../world/gen/types';

export type PlaceKind = 'seat' | 'window' | 'wall';

/** Somewhere to sit, to look at something or to lean on. */
export interface Place {
  readonly kind: PlaceKind;
  /** Where somebody is while they use it, and the way they face. */
  readonly x: number;
  readonly z: number;
  readonly nx: number;
  readonly nz: number;
  /** Where they stand before it; the same place if there is nothing to sit or lean on. */
  readonly frontX: number;
  readonly frontZ: number;
  /** Round it on either side: from behind nobody gets on it. */
  readonly round: readonly { x: number; z: number }[];
  /** The piece of furniture it belongs to (−1: a building). */
  readonly prop: number;
  /** The one next to it, for two who came together. */
  mate: Place | null;
  /** Who has taken it. */
  by: object | null;
}

const BENCH = {
  /** Two people sit this far from its middle, and this far before it (m). */
  apart: 0.42,
  seat: 0.02,
  front: 0.64,
  /** Past its ends (m). */
  end: 1.3,
  /** Nothing else stands from the backrest to the feet, twice `room`, and within `free` of it (m). */
  room: 0.3,
  free: 0.35,
} as const;
/** Before a shop window: so far from the wall, and on either side of the entrance under the sign (m). */
const WINDOW = { off: 1.15, beside: [1.3, 2.4] } as const;
const WALL = {
  /** The back touches the wall when the feet are this far away; before that they stand here (m). */
  lean: 0.18,
  front: 0.5,
  /** Near the corners of buildings, on walls at least this long. */
  corner: 1.3,
  least: 6,
} as const;
const CELL = 12;

/** Benches, shop windows and walls of a city. Nobody leans on the houses of the suburbs. */
export function pastimePlaces({
  props,
  signs,
  buildings,
}: Pick<CityLayout, 'props' | 'signs' | 'buildings'>): Place[] {
  const places: Place[] = [];
  const add = (
    kind: PlaceKind,
    x: number,
    z: number,
    nx: number,
    nz: number,
    more: Partial<Pick<Place, 'frontX' | 'frontZ' | 'round' | 'prop'>> = {},
  ): Place => {
    const place = {
      ...{ kind, x, z, nx, nz, frontX: x, frontZ: z, round: [], prop: -1, mate: null, by: null },
      ...more,
    };
    places.push(place);
    return place;
  };
  const pair = (a: Place, b: Place): void => {
    a.mate = b;
    b.mate = a;
  };
  // Some benches have a lamp or a tree in the way: nobody sits in it.
  const others = new SpatialHash2D(CELL, Math.max(1, props.length));
  props.forEach(({ type, x, z }, i) => {
    if (type !== 'bench') others.insertPoint(i, x, z);
  });
  const near: number[] = [];
  props.forEach((p, prop) => {
    if (p.type !== 'bench') return;
    const nx = Math.sin(p.rotY);
    const nz = Math.cos(p.rotY);
    const round = [1, -1].map((s) => ({ x: p.x + nz * s * BENCH.end, z: p.z - nx * s * BENCH.end }));
    const [left, right] = [1, -1].map((s) => {
      const x = p.x + nz * s * BENCH.apart;
      const z = p.z - nx * s * BENCH.apart;
      others.queryRadius(x + nx * BENCH.room, z + nz * BENCH.room, BENCH.room + BENCH.free, near);
      if (near.length > 0) return null;
      return add('seat', x + nx * BENCH.seat, z + nz * BENCH.seat, nx, nz, {
        frontX: x + nx * BENCH.front,
        frontZ: z + nz * BENCH.front,
        round,
        prop,
      });
    });
    if (left && right) pair(left, right);
  });
  for (const { x, z, rotY, width, billboard } of signs) {
    if (billboard) continue;
    const nx = Math.sin(rotY);
    const nz = Math.cos(rotY);
    for (const side of [1, -1]) {
      const [near, far] = WINDOW.beside
        .filter((beside) => beside < width / 2)
        .map((beside) =>
          add(
            'window',
            x + nx * WINDOW.off + nz * side * beside,
            z + nz * WINDOW.off - nx * side * beside,
            -nx,
            -nz,
          ),
        );
      if (near && far) pair(near, far);
    }
  }
  for (const { style, tiers } of buildings) {
    if (style === 'house') continue;
    const outline = tiers[0]?.footprint ?? [];
    outline.forEach((a, i) => {
      const b = outline[(i + 1) % outline.length];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const length = Math.hypot(dx, dz);
      if (length < WALL.least) return;
      const inward = perpendicular({ x: dx / length, z: dz / length });
      const nx = -inward.x;
      const nz = -inward.z;
      for (const s of [WALL.corner, length - WALL.corner]) {
        const x = a.x + (dx / length) * s;
        const z = a.z + (dz / length) * s;
        add('wall', x + nx * WALL.lean, z + nz * WALL.lean, nx, nz, {
          frontX: x + nx * WALL.front,
          frontZ: z + nz * WALL.front,
        });
      }
    });
  }
  return places;
}

/** Finds places near somebody. */
export class PastimePlaces {
  private readonly grid: SpatialHash2D;
  private readonly found: number[] = [];

  constructor(
    private readonly places: readonly Place[],
    /** Furniture that was knocked over is no use to anybody. */
    private readonly gone: (prop: number) => boolean,
  ) {
    this.grid = new SpatialHash2D(CELL, Math.max(1, places.length));
    places.forEach((p, i) => this.grid.insertPoint(i, p.frontX, p.frontZ));
  }

  /** The nearest free one within `reach` that `fits`; `two`: with a free one beside it. */
  nearest(
    kind: PlaceKind,
    x: number,
    z: number,
    reach: number,
    two: boolean,
    fits: (place: Place) => boolean,
  ): Place | null {
    this.grid.queryRadius(x, z, reach, this.found);
    let best: Place | null = null;
    let least = reach;
    for (const i of this.found) {
      const place = this.places[i];
      if (place.kind !== kind) continue;
      const d = Math.hypot(place.frontX - x, place.frontZ - z);
      if (d >= least || !this.free(place) || (two && !(place.mate && this.free(place.mate)))) continue;
      if (!fits(place)) continue;
      best = place;
      least = d;
    }
    return best;
  }

  free({ by, prop }: Place): boolean {
    return by === null && (prop < 0 || !this.gone(prop));
  }
}
