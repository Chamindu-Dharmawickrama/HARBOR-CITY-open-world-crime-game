import type * as THREE from 'three';

/** The shape of dents. */
export const DENT = {
  /** Nothing is pushed in farther than this (m), however often it is hit. */
  deepest: 0.3,
  /** Around the place that is hit the body gives way up to this far (m). */
  radius: 0.8,
  /** Crumpling: how uneven a dent is, along the push and up or down, as shares of its depth. */
  uneven: 0.22,
  fold: 0.16,
  /** A vehicle remembers this many dents. Blows closer than `same` (m) to an older one deepen that one. */
  most: 8,
  same: 0.4,
} as const;

/** One dent: the box that was touched (in the axes of the vehicle), the way it was pushed, and how far (m). */
export interface Dent {
  readonly min: [number, number, number];
  readonly max: [number, number, number];
  readonly way: [number, number, number];
  depth: number;
}

/**
 * The dents of one vehicle. They are kept as they were made, not as moved corners of a mesh, so that every mesh of it
 * can be given the same ones at any time.
 */
export class Dents {
  readonly list: Dent[] = [];

  /**
   * Adds a dent, or makes an old one at the same place deeper (`sameBlow`: by the whole of `depth`, because the blow
   * that made it is still going on).
   */
  add(area: THREE.Box3, way: THREE.Vector3Like, depth: number, sameBlow = false): Dent {
    const { min, max } = area;
    for (const d of this.list) {
      const near =
        Math.abs(d.min[0] + d.max[0] - min.x - max.x) +
          Math.abs(d.min[1] + d.max[1] - min.y - max.y) +
          Math.abs(d.min[2] + d.max[2] - min.z - max.z) <
        2 * DENT.same;
      if (!near || d.way[0] * way.x + d.way[1] * way.y + d.way[2] * way.z < 0.8) continue;
      d.depth = sameBlow ? d.depth + depth : Math.sqrt(d.depth * d.depth + depth * depth);
      return d;
    }
    // Full: the shallowest one goes.
    if (this.list.length === DENT.most) {
      let shallow = 0;
      for (let i = 1; i < this.list.length; i++)
        if (this.list[i].depth < this.list[shallow].depth) shallow = i;
      this.list.splice(shallow, 1);
    }
    const dent: Dent = {
      min: [min.x, min.y, min.z],
      max: [max.x, max.y, max.z],
      way: [way.x, way.y, way.z],
      depth,
    };
    this.list.push(dent);
    return dent;
  }

  clear(): void {
    this.list.length = 0;
  }
}

/** Evenly down from 1 at the touched place to 0 at the rim, without an edge at either end. */
function fade(u: number): number {
  return u >= 1 ? 0 : u < 0.5 ? 1 - 2 * u * u : 2 * (1 - u) * (1 - u);
}

/**
 * How unevenly metal gives way at a place: two numbers −1 … 1 that change over some 40 cm. The same for every mesh,
 * and for all corners that meet at a place, so that nothing tears open.
 */
export function crumpleAt(x: number, y: number, z: number, out: { along: number; fold: number }): void {
  out.along =
    (Math.sin(9.1 * x + 5.3 * y + 1.7) + Math.sin(11.3 * z - 6.1 * x) + Math.sin(10.7 * y + 7.9 * z)) / 3;
  out.fold =
    (Math.sin(12.7 * z + 3.9 * x) + Math.sin(8.3 * x - 9.7 * y + 0.6) + Math.sin(7.1 * z + 8.9 * y)) / 3;
}

/**
 * Writes into `out` where the dents push the place (x, y, z) of the sound body (from index `o` on), given how
 * unevenly it gives way there. True if it moves at all.
 */
export function pushed(
  dents: readonly Dent[],
  x: number,
  y: number,
  z: number,
  along: number,
  fold: number,
  out: Float32Array,
  o: number,
): boolean {
  let mx = 0;
  let my = 0;
  let mz = 0;
  for (let i = 0; i < dents.length; i++) {
    const { min, max, way, depth } = dents[i];
    const dx = x < min[0] ? min[0] - x : x > max[0] ? x - max[0] : 0;
    const dy = y < min[1] ? min[1] - y : y > max[1] ? y - max[1] : 0;
    const dz = z < min[2] ? min[2] - z : z > max[2] ? z - max[2] : 0;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 >= DENT.radius * DENT.radius) continue;
    const push = depth * fade(Math.sqrt(d2) / DENT.radius);
    const main = push * (1 + DENT.uneven * along);
    mx += way[0] * main;
    my += way[1] * main + push * DENT.fold * fold;
    mz += way[2] * main;
  }
  const m2 = mx * mx + my * my + mz * mz;
  if (m2 === 0) {
    out[o] = x;
    out[o + 1] = y;
    out[o + 2] = z;
    return false;
  }
  // The more a place has given way, the less it still does.
  const share = m2 / (DENT.deepest * DENT.deepest);
  const k = 1 / Math.sqrt(Math.sqrt(1 + share * share));
  out[o] = x + mx * k;
  out[o + 1] = y + my * k;
  out[o + 2] = z + mz * k;
  return true;
}
