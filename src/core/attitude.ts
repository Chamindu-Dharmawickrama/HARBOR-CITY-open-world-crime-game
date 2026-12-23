/** A rotation as Rapier and three.js store it. */
export interface QuatLike {
  x: number;
  y: number;
  z: number;
  w: number;
}

/** How a body lies: on its wheels, on a side, on its roof, or standing on its nose or tail. */
export type Attitude = 'wheels' | 'side' | 'roof' | 'end';

/** Leaning further than this from upright (60°: cosine) a vehicle no longer stands on its wheels. */
const WHEELS = 0.5;
/** Nose or tail pointing up more steeply than this (sine): it stands on its end. */
const END = 0.7;
/** Horizontal share of the forward direction below which it says nothing about the heading. */
const LEVEL = 0.25;

/** Vertical part of the body's up direction: 1 upright, 0 on its side, −1 upside down. */
export function upOf(q: QuatLike): number {
  return 1 - 2 * (q.x * q.x + q.z * q.z);
}

export function attitudeOf(q: QuatLike): Attitude {
  const up = upOf(q);
  if (up > WHEELS) return 'wheels';
  const nose = 2 * (q.y * q.z - q.w * q.x);
  if (Math.abs(nose) > END) return 'end';
  return up < -WHEELS ? 'roof' : 'side';
}

/**
 * Compass heading (yaw, 0 = +Z) of a body however it lies. `2 · atan2(y, w)` holds only while it stands
 * upright: upside down it is meaningless. On its nose or tail: the way it will point once it drops
 * back onto its wheels.
 */
export function headingOf(q: QuatLike): number {
  const fx = 2 * (q.x * q.z + q.w * q.y);
  const fz = 1 - 2 * (q.x * q.x + q.y * q.y);
  if (fx * fx + fz * fz > LEVEL * LEVEL) return Math.atan2(fx, fz);
  const nose = 2 * (q.y * q.z - q.w * q.x);
  const ux = 2 * (q.x * q.y - q.w * q.z);
  const uz = 2 * (q.y * q.z + q.w * q.x);
  return nose < 0 ? Math.atan2(ux, uz) : Math.atan2(-ux, -uz);
}

/** Half the height of a box (half extents hx, hy, hz) turned by `q`: how high its centre lies on flat ground. */
export function supportOf(q: QuatLike, hx: number, hy: number, hz: number): number {
  return (
    Math.abs(2 * (q.x * q.y + q.w * q.z)) * hx +
    Math.abs(upOf(q)) * hy +
    Math.abs(2 * (q.y * q.z - q.w * q.x)) * hz
  );
}

/** How far a box turned by `q` reaches from its centre along the horizontal direction (dx, dz). */
export function reachOf(q: QuatLike, hx: number, hy: number, hz: number, dx: number, dz: number): number {
  // Columns of the rotation matrix (the box's axes in the world), dotted with the direction.
  const ax = (1 - 2 * (q.y * q.y + q.z * q.z)) * dx + 2 * (q.x * q.z - q.w * q.y) * dz;
  const ay = 2 * (q.x * q.y - q.w * q.z) * dx + 2 * (q.y * q.z + q.w * q.x) * dz;
  const az = 2 * (q.x * q.z + q.w * q.y) * dx + (1 - 2 * (q.x * q.x + q.y * q.y)) * dz;
  return Math.abs(ax) * hx + Math.abs(ay) * hy + Math.abs(az) * hz;
}

/** Rotation of a vehicle standing on ground with the (unit) normal (nx, ny, nz), facing `yaw`. */
export function standingOn(yaw: number, nx: number, ny: number, nz: number, out: QuatLike): QuatLike {
  // Forward along the slope, left = up × forward (frame: +X left, +Y up, +Z forward).
  let fx = Math.sin(yaw);
  let fy = 0;
  let fz = Math.cos(yaw);
  const into = fx * nx + fz * nz;
  fx -= nx * into;
  fy -= ny * into;
  fz -= nz * into;
  const len = Math.hypot(fx, fy, fz) || 1;
  fx /= len;
  fy /= len;
  fz /= len;
  const lx = ny * fz - nz * fy;
  const ly = nz * fx - nx * fz;
  const lz = nx * fy - ny * fx;
  // Matrix (columns left, up, forward) → quaternion, by its largest component.
  const trace = lx + ny + fz;
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2;
    out.w = s / 4;
    out.x = (nz - fy) / s;
    out.y = (fx - lz) / s;
    out.z = (ly - nx) / s;
  } else if (lx > ny && lx > fz) {
    const s = Math.sqrt(1 + lx - ny - fz) * 2;
    out.w = (nz - fy) / s;
    out.x = s / 4;
    out.y = (nx + ly) / s;
    out.z = (fx + lz) / s;
  } else if (ny > fz) {
    const s = Math.sqrt(1 + ny - lx - fz) * 2;
    out.w = (fx - lz) / s;
    out.x = (nx + ly) / s;
    out.y = s / 4;
    out.z = (fy + nz) / s;
  } else {
    const s = Math.sqrt(1 + fz - lx - ny) * 2;
    out.w = (ly - nx) / s;
    out.x = (fx + lz) / s;
    out.y = (fy + nz) / s;
    out.z = s / 4;
  }
  return out;
}
