import { Rng } from '../../../core/rng';

/**
 * Head shape as a signed distance field in head-local coordinates (metres for a reference
 * head, origin at the head joint on top of the neck, facing +Z, +X = the character's left):
 * cranium, face, jaw, chin, cheekbones and brow ridge smoothly united, eye sockets and the mouth
 * line carved, nose and lips added. The mesh samples it along rays from a centre inside the head
 * (the head is star-shaped from there apart from the ears, which are separate).
 */
export interface FaceParams {
  /** Overall width (cranium and face). */
  width: number;
  /** Lower face length. */
  length: number;
  jaw: number;
  chin: number;
  cheek: number;
  brow: number;
  nose: number;
  noseWidth: number;
  lips: number;
  /** Eye socket depth. */
  socket: number;
}

export const FACE_VARIANTS = 8;

/** Ray-sampling centre of the head. */
export const HEAD_CENTRE = { x: 0, y: 0.09, z: 0 } as const;
/** Eyeball centres (left eye; the right one mirrors x) and radius. */
export const EYE = { x: 0.032, y: 0.103, z: 0.064, r: 0.0118 } as const;

export function faceParams(feminine: boolean, variant: number): FaceParams {
  const r = new Rng(`face:${feminine ? 'f' : 'm'}:${variant}`);
  const v = (spread: number): number => 1 + r.range(-spread, spread);
  return feminine
    ? {
        width: 0.96 * v(0.04),
        length: 0.95 * v(0.05),
        jaw: 0.86 * v(0.06),
        chin: 0.86 * v(0.12),
        cheek: 1.04 * v(0.12),
        brow: 0.55 * v(0.2),
        nose: 0.86 * v(0.15),
        noseWidth: 0.9 * v(0.12),
        lips: 1.12 * v(0.12),
        socket: 0.9 * v(0.15),
      }
    : {
        width: 1.0 * v(0.05),
        length: 1.0 * v(0.06),
        jaw: 1.0 * v(0.08),
        chin: 1.0 * v(0.15),
        cheek: 1.0 * v(0.12),
        brow: 1.0 * v(0.2),
        nose: 1.0 * v(0.18),
        noseWidth: 1.0 * v(0.15),
        lips: 0.95 * v(0.12),
        socket: 1.0 * v(0.15),
      };
}

function ellipsoid(
  px: number,
  py: number,
  pz: number,
  cx: number,
  cy: number,
  cz: number,
  rx: number,
  ry: number,
  rz: number,
): number {
  const x = (px - cx) / rx;
  const y = (py - cy) / ry;
  const z = (pz - cz) / rz;
  const k0 = Math.sqrt(x * x + y * y + z * z);
  const x2 = x / rx;
  const y2 = y / ry;
  const z2 = z / rz;
  const k1 = Math.sqrt(x2 * x2 + y2 * y2 + z2 * z2);
  return k1 > 1e-9 ? (k0 * (k0 - 1)) / k1 : -Math.min(rx, ry, rz);
}

function capsule(
  px: number,
  py: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  r: number,
): number {
  const pax = px - ax;
  const pay = py - ay;
  const paz = pz - az;
  const bax = bx - ax;
  const bay = by - ay;
  const baz = bz - az;
  const h = Math.min(
    1,
    Math.max(0, (pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz)),
  );
  const dx = pax - bax * h;
  const dy = pay - bay * h;
  const dz = paz - baz * h;
  return Math.sqrt(dx * dx + dy * dy + dz * dz) - r;
}

function smin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

function smax(a: number, b: number, k: number): number {
  return -smin(-a, -b, k);
}

/** Signed distance to the head surface (negative inside). */
export function headSdf(f: FaceParams, px: number, py: number, pz: number): number {
  const w = f.width;
  const ax = Math.abs(px); // left-right symmetric
  let d = ellipsoid(ax, py, pz, 0, 0.118, -0.008, 0.074 * w, 0.093, 0.099);
  d = smin(d, ellipsoid(ax, py, pz, 0, 0.062, 0.03, 0.064 * w, 0.07 * f.length, 0.064), 0.03);
  d = smin(
    d,
    ellipsoid(ax, py, pz, 0, 0.024 - 0.006 * (f.length - 1), 0.022, 0.058 * w * f.jaw, 0.036, 0.06),
    0.026,
  );
  d = smin(d, ellipsoid(ax, py, pz, 0, 0.002, 0.069, 0.021 * f.chin, 0.019 * f.chin, 0.021), 0.022);
  d = smin(d, ellipsoid(ax, py, pz, 0.046 * w, 0.077, 0.052, 0.021 * f.cheek, 0.016, 0.022 * f.cheek), 0.02);
  d = smin(
    d,
    ellipsoid(ax, py, pz, 0, 0.124, 0.072, 0.056 * w, 0.012 + 0.004 * f.brow, 0.019 + 0.005 * f.brow),
    0.02,
  );
  // Eye sockets.
  d = smax(d, -ellipsoid(ax, py, pz, EYE.x, EYE.y, 0.087, 0.019, 0.0125, 0.017 * f.socket), 0.011);
  // Nose: bridge, tip, wings (tip ~1.7 cm ahead of the brow, as in a real profile).
  const tipZ = 0.099 + 0.007 * f.nose;
  const nose = Math.min(
    capsule(ax, py, pz, 0, 0.112, 0.088, 0, 0.077, tipZ - 0.004, 0.0068 * f.noseWidth),
    ellipsoid(ax, py, pz, 0, 0.0715, tipZ - 0.005, 0.0098 * f.noseWidth, 0.0088, 0.0102),
    ellipsoid(ax, py, pz, 0.0118 * f.noseWidth, 0.0665, 0.089, 0.0085 * f.noseWidth, 0.0072, 0.009),
  );
  d = smin(d, nose, 0.008);
  // Lips (a little ahead of the face, the upper one over the lower) and the mouth line.
  const lips = Math.min(
    ellipsoid(ax, py, pz, 0, 0.0445, 0.0835, 0.0222, 0.0056 * f.lips, 0.0098 * f.lips),
    ellipsoid(ax, py, pz, 0, 0.0328, 0.081, 0.0198, 0.0066 * f.lips, 0.0102 * f.lips),
  );
  d = smin(d, lips, 0.007);
  d = smax(d, -ellipsoid(ax, py, pz, 0, 0.0388, 0.0935, 0.021, 0.0013, 0.011), 0.0025);
  return d;
}

/** Distance from HEAD_CENTRE to the outermost surface along a unit direction. */
export function headRadius(f: FaceParams, dx: number, dy: number, dz: number): number {
  const c = HEAD_CENTRE;
  let t = 0.2;
  let prev = t;
  for (let i = 0; i < 160; i++) {
    const d = headSdf(f, c.x + dx * t, c.y + dy * t, c.z + dz * t);
    if (d <= 0) {
      // Crossed: bisect between the last outside point and this one.
      let lo = t;
      let hi = prev;
      for (let k = 0; k < 14; k++) {
        const mid = (lo + hi) / 2;
        if (headSdf(f, c.x + dx * mid, c.y + dy * mid, c.z + dz * mid) > 0) hi = mid;
        else lo = mid;
      }
      return (lo + hi) / 2;
    }
    prev = t;
    t -= Math.min(0.006, Math.max(0.0004, d * 0.6));
    if (t <= 0.005) break;
  }
  return 0.05;
}

/** A lat-long grid of ray directions around HEAD_CENTRE (θ 0 = front, φ 0 = up). */
export interface HeadGrid {
  readonly columns: number;
  /** Latitude rings between the poles. */
  readonly rows: number;
  /** Unit directions per (row, column), row-major, xyz. */
  readonly dirs: Float64Array;
  readonly theta: Float64Array;
  readonly phi: Float64Array;
}

/** Longitude with denser sampling toward the face; latitude denser around the eyes and mouth. */
export function headGrid(columns: number, rows: number): HeadGrid {
  const theta = new Float64Array(columns);
  for (let j = 0; j < columns; j++) {
    const x = (2 * j) / columns - 1; // −1..1, 0 = front
    theta[j] = Math.PI * (0.55 * x + 0.45 * Math.sign(x) * x * x);
  }
  const phi = new Float64Array(rows);
  for (let i = 0; i < rows; i++) {
    const u = (i + 1) / (rows + 1);
    phi[i] = Math.PI * (u + 0.075 * Math.sin(2 * Math.PI * u));
  }
  const dirs = new Float64Array(rows * columns * 3);
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < columns; j++) {
      const o = (i * columns + j) * 3;
      dirs[o] = Math.sin(phi[i]) * Math.sin(theta[j]);
      dirs[o + 1] = Math.cos(phi[i]);
      dirs[o + 2] = Math.sin(phi[i]) * Math.cos(theta[j]);
    }
  }
  return { columns, rows, dirs, theta, phi };
}

const radiusCache = new Map<string, Float64Array>();

/**
 * Surface radii for every grid direction plus the two poles (last two entries: top, bottom).
 * Cached per face variant and grid (a head costs a few milliseconds to sample once).
 */
export function headRadii(feminine: boolean, variant: number, grid: HeadGrid): Float64Array {
  const key = `${feminine ? 'f' : 'm'}${variant}:${grid.columns}x${grid.rows}`;
  const cached = radiusCache.get(key);
  if (cached) return cached;
  const f = faceParams(feminine, variant);
  const n = grid.rows * grid.columns;
  const out = new Float64Array(n + 2);
  for (let k = 0; k < n; k++)
    out[k] = headRadius(f, grid.dirs[k * 3], grid.dirs[k * 3 + 1], grid.dirs[k * 3 + 2]);
  out[n] = headRadius(f, 0, 1, 0);
  out[n + 1] = headRadius(f, 0, -1, 0);
  radiusCache.set(key, out);
  return out;
}

/**
 * The front surface point at head-local (x, y): marches in from the front along −Z (for
 * placing eyebrows on the brow). Returns the surface z.
 */
export function frontSurfaceZ(f: FaceParams, x: number, y: number): number {
  let z = 0.16;
  for (let i = 0; i < 200; i++) {
    const d = headSdf(f, x, y, z);
    if (d <= 0) return z;
    z -= Math.min(0.004, Math.max(0.0003, d * 0.6));
    if (z < -0.05) break;
  }
  return z;
}
