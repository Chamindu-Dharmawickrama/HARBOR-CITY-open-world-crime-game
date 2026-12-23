import type { Rotation, Vector } from '@dimforge/rapier3d-compat';
import { hullShapeOf } from './sim/raycast-vehicle';
import type { VehicleDef } from './vehicle-def';

/** One of the boxes a vehicle is made of, in its own frame (+X left, +Y up, +Z forward). */
interface Box {
  readonly hx: number;
  readonly hy: number;
  readonly hz: number;
  readonly cy: number;
  readonly cz: number;
}

/** Lower body and cabin, as their colliders. */
const boxesOf = new WeakMap<VehicleDef, readonly Box[]>();
function boxes(def: VehicleDef): readonly Box[] {
  let list = boxesOf.get(def);
  if (!list) {
    const s = hullShapeOf(def);
    const body = { hx: s.halfWidth, hy: s.bodyHeight / 2, hz: def.length / 2 };
    list = [{ ...body, cy: def.clearance + body.hy, cz: s.centreZ }];
    if (s.cabinHeight > 0)
      list = [
        ...list,
        {
          hx: def.width * 0.42,
          hy: s.cabinHeight / 2,
          hz: s.cabinLength / 2,
          cy: def.clearance + s.bodyHeight + s.cabinHeight / 2,
          cz: s.cabinCentre,
        },
      ];
    boxesOf.set(def, list);
  }
  return list;
}

/** Someone standing in a vehicle's way: how far they have to move, and where. */
export interface WayOut {
  /** Metres along (nx, nz), a horizontal unit vector away from the vehicle. */
  depth: number;
  nx: number;
  nz: number;
  /** The place on the person where they are touched. */
  x: number;
  y: number;
  z: number;
}

export function createWayOut(): WayOut {
  return { depth: 0, nx: 0, nz: 1, x: 0, y: 0, z: 0 };
}

/** Heights at which a body is tested, as shares of its height. */
const HEIGHTS = [0.2, 0.5, 0.8] as const;
/** A face that looks up more than this carries people, it does not push them aside. */
const ON_TOP = 0.7;

const local: Vector = { x: 0, y: 0, z: 0 };
const normal: Vector = { x: 0, y: 0, z: 0 };

function turn(q: Rotation, sign: 1 | -1, v: Vector): void {
  const qx = q.x * sign;
  const qy = q.y * sign;
  const qz = q.z * sign;
  const tx = 2 * (qy * v.z - qz * v.y);
  const ty = 2 * (qz * v.x - qx * v.z);
  const tz = 2 * (qx * v.y - qy * v.x);
  const { x, y, z } = v;
  v.x = x + q.w * tx + qy * tz - qz * ty;
  v.y = y + q.w * ty + qz * tx - qx * tz;
  v.z = z + q.w * tz + qx * ty - qy * tx;
}

/**
 * Does someone with their feet at (x, y, z) stand inside a vehicle, or closer than `radius` to it? Then
 * `out` gets the shortest horizontal way out. People on its roof or hood stand outside.
 */
export function wayOutOf(
  def: VehicleDef,
  at: Vector,
  q: Rotation,
  x: number,
  y: number,
  z: number,
  height: number,
  radius: number,
  out: WayOut,
): boolean {
  out.depth = 0;
  for (const share of HEIGHTS) {
    local.x = x - at.x;
    local.y = y + share * height - at.y;
    local.z = z - at.z;
    turn(q, -1, local);
    for (const b of boxes(def)) {
      const depth = depthIn(b, q, radius);
      if (depth <= out.depth) continue;
      out.depth = depth;
      out.nx = normal.x;
      out.nz = normal.z;
      out.y = y + share * height;
    }
  }
  if (out.depth <= 0) return false;
  out.x = x - out.nx * radius;
  out.z = z - out.nz * radius;
  return true;
}

const relative: Vector = { x: 0, y: 0, z: 0 };

/**
 * Will a vehicle with this velocity run into someone who stands outside it within `dt`? Then `out` gets the
 * side they are hit from, as the way out of the vehicle (`depth` 0), and the place on them.
 */
export function willHit(
  def: VehicleDef,
  at: Vector,
  q: Rotation,
  velocity: Vector,
  x: number,
  y: number,
  z: number,
  height: number,
  radius: number,
  dt: number,
  out: WayOut,
): boolean {
  // Seen from the vehicle, they come toward it.
  relative.x = -velocity.x * dt;
  relative.y = -velocity.y * dt;
  relative.z = -velocity.z * dt;
  turn(q, -1, relative);
  let first = 1;
  let found = false;
  for (const share of HEIGHTS) {
    local.x = x - at.x;
    local.y = y + share * height - at.y;
    local.z = z - at.z;
    turn(q, -1, local);
    for (const b of boxes(def)) {
      const t = entry(b, radius);
      if (t > first || !level(q, face.x, 0, face.z)) continue;
      first = t;
      found = true;
      out.depth = 0;
      out.nx = normal.x;
      out.nz = normal.z;
      out.x = x - normal.x * radius;
      out.y = y + share * height;
      out.z = z - normal.z * radius;
    }
  }
  return found;
}

/** The side of the box a ball enters it by, in the axes of the vehicle. */
const face = { x: 0, z: 0 };

/** When a ball that starts at `local` and moves by `relative` gets into a box (0..1); else Infinity. */
function entry(b: Box, radius: number): number {
  let from = -Infinity;
  let to = Infinity;
  let axis = 1;
  for (let i = 0; i < 3; i++) {
    const p = i === 0 ? local.x : i === 1 ? local.y - b.cy : local.z - b.cz;
    const d = i === 0 ? relative.x : i === 1 ? relative.y : relative.z;
    const h = (i === 0 ? b.hx : i === 1 ? b.hy : b.hz) + radius;
    if (Math.abs(d) < 1e-9) {
      if (Math.abs(p) >= h) return Infinity;
      continue;
    }
    const t0 = ((d > 0 ? -h : h) - p) / d;
    if (t0 > from) {
      from = t0;
      axis = i;
    }
    to = Math.min(to, ((d > 0 ? h : -h) - p) / d);
  }
  // Already inside, or past it; from above or below nobody is run over.
  if (from < 0 || from > 1 || from >= to || axis === 1) return Infinity;
  face.x = axis === 0 ? -Math.sign(relative.x) : 0;
  face.z = axis === 2 ? -Math.sign(relative.z) : 0;
  return from;
}

/** How deep a ball at `local` is in a box, along `normal` (world, horizontal). */
function depthIn(b: Box, q: Rotation, radius: number): number {
  const ly = local.y - b.cy;
  const lz = local.z - b.cz;
  const dx = local.x - Math.max(-b.hx, Math.min(b.hx, local.x));
  const dy = ly - Math.max(-b.hy, Math.min(b.hy, ly));
  const dz = lz - Math.max(-b.hz, Math.min(b.hz, lz));
  const d2 = dx * dx + dy * dy + dz * dz;
  if (d2 > radius * radius) return 0;
  if (d2 > 1e-8) {
    const d = Math.sqrt(d2);
    return level(q, dx / d, dy / d, dz / d) ? (radius - d) / normal.y : 0;
  }
  // The middle of the ball is inside: out through the nearest side.
  let best = 0;
  let bx = 0;
  let bz = 0;
  for (let axis = 0; axis < 3; axis++) {
    const p = axis === 0 ? local.x : axis === 1 ? ly : lz;
    const h = axis === 0 ? b.hx : axis === 1 ? b.hy : b.hz;
    const side = p >= 0 ? 1 : -1;
    if (!level(q, axis === 0 ? side : 0, axis === 1 ? side : 0, axis === 2 ? side : 0)) continue;
    const depth = (h - Math.abs(p) + radius) / normal.y;
    if (best > 0 && depth >= best) continue;
    best = depth;
    bx = normal.x;
    bz = normal.z;
  }
  normal.x = bx;
  normal.z = bz;
  return best;
}

/**
 * Turns a direction of the vehicle into the world and lays it flat: `normal` gets the unit vector, its `y`
 * how much of the direction was level. False for faces that look up or down.
 */
function level(q: Rotation, x: number, y: number, z: number): boolean {
  normal.x = x;
  normal.y = y;
  normal.z = z;
  turn(q, 1, normal);
  if (Math.abs(normal.y) > ON_TOP) return false;
  const flat = Math.hypot(normal.x, normal.z);
  normal.x /= flat;
  normal.z /= flat;
  normal.y = flat;
  return true;
}
