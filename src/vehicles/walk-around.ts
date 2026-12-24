/** Room kept between a person's middle and the car they walk around (m). */
const CLEARANCE = 0.5;
/** A path this close to the body cuts through it (m). */
const GRAZE = 0.25;

/** The corners of a car seen from above, in turn round it: the signs of x and z. */
const CORNERS = [
  [1, 1],
  [1, -1],
  [-1, -1],
  [-1, 1],
] as const;

/**
 * Where to walk next to get from (px, pz) to (tx, tz) without walking through a car, everything in
 * the car's frame (x across, z along; its half width and half length, `centre` along z). Writes the
 * target itself when the straight way is free, else the next corner of the shorter way round. Corners
 * whose bit is set in `closed` cannot be used (`cornersTaken`). Returns whether a detour is needed.
 */
export function walkAround(
  px: number,
  pz: number,
  tx: number,
  tz: number,
  halfWidth: number,
  halfLength: number,
  out: { x: number; z: number },
  centre = 0,
  closed = 0,
): boolean {
  out.x = tx;
  out.z = tz;
  const gw = halfWidth + GRAZE;
  const gl = halfLength + GRAZE;
  pz -= centre;
  tz -= centre;
  if (!crossesBox(px, pz, tx, tz, gw, gl)) return false;
  const w = halfWidth + CLEARANCE;
  const l = halfLength + CLEARANCE;
  let shortest = Infinity;
  for (let first = 0; first < 4; first++) {
    const fx = CORNERS[first][0] * w;
    const fz = CORNERS[first][1] * l;
    if (closed & (1 << first) || crossesBox(px, pz, fx, fz, gw, gl)) continue;
    for (let turn = -1; turn <= 1; turn += 2) {
      // From corner to corner until the target is in sight.
      let way = Math.hypot(fx - px, fz - pz);
      let x = fx;
      let z = fz;
      for (let k = 1; k <= 4 && way < shortest; k++) {
        if (!crossesBox(x, z, tx, tz, gw, gl)) {
          way += Math.hypot(tx - x, tz - z);
          if (way < shortest) {
            shortest = way;
            out.x = fx;
            out.z = fz + centre;
          }
          break;
        }
        const next = (first + turn * k + 8) % 4;
        if (closed & (1 << next)) break;
        const nx = CORNERS[next][0] * w;
        const nz = CORNERS[next][1] * l;
        way += Math.hypot(nx - x, nz - z);
        x = nx;
        z = nz;
      }
    }
  }
  return shortest < Infinity;
}

/** Which corners of the way round a car are taken, as bits for `walkAround`. `taken` gets a point in the car's frame. */
export function cornersTaken(
  halfWidth: number,
  halfLength: number,
  centre: number,
  taken: (x: number, z: number) => boolean,
): number {
  let bits = 0;
  CORNERS.forEach(([sx, sz], i) => {
    if (taken(sx * (halfWidth + CLEARANCE), sz * (halfLength + CLEARANCE) + centre)) bits |= 1 << i;
  });
  return bits;
}

/** Is a point so close to the car (or in it) that nobody can stand there? */
export function insideCar(
  x: number,
  z: number,
  halfWidth: number,
  halfLength: number,
  centre: number,
): boolean {
  return Math.abs(x) < halfWidth + GRAZE && Math.abs(z - centre) < halfLength + GRAZE;
}

/** Does the segment pass through the box around the origin? */
function crossesBox(px: number, pz: number, tx: number, tz: number, w: number, l: number): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = tx - px;
  const dz = tz - pz;
  for (let axis = 0; axis < 2; axis++) {
    const p = axis === 0 ? px : pz;
    const d = axis === 0 ? dx : dz;
    const h = axis === 0 ? w : l;
    if (Math.abs(d) < 1e-6) {
      if (Math.abs(p) >= h) return false;
      continue;
    }
    const a = (-h - p) / d;
    const b = (h - p) / d;
    t0 = Math.max(t0, Math.min(a, b));
    t1 = Math.min(t1, Math.max(a, b));
  }
  // Touching the edge (a door stands right beside the car) is not crossing it.
  return t1 - t0 > 0.02;
}
