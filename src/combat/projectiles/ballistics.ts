/** Projectile maths under gravity (no drag). Pure. */

export const GRAVITY = 9.81;

/**
 * Launch velocity that lands a throw of speed `speed` from `from` on `to` along the low arc.
 * When the target is out of reach, the 45° throw toward it (maximum range) is returned instead.
 * Writes into `out` and returns true if the target is reachable.
 */
export function solveThrow(
  fx: number,
  fy: number,
  fz: number,
  tx: number,
  ty: number,
  tz: number,
  speed: number,
  out: { x: number; y: number; z: number },
  gravity = GRAVITY,
): boolean {
  const dx = tx - fx;
  const dz = tz - fz;
  const dy = ty - fy;
  const x = Math.hypot(dx, dz);
  const ux = x > 1e-6 ? dx / x : 0;
  const uz = x > 1e-6 ? dz / x : 1;
  const v2 = speed * speed;
  const disc = v2 * v2 - gravity * (gravity * x * x + 2 * dy * v2);
  let angle: number;
  let reachable = true;
  if (x < 1e-6) angle = dy >= 0 ? Math.PI / 2 : -Math.PI / 2;
  else if (disc < 0) {
    angle = Math.PI / 4;
    reachable = false;
  } else angle = Math.atan2(v2 - Math.sqrt(disc), gravity * x);
  const c = Math.cos(angle);
  out.x = ux * c * speed;
  out.y = Math.sin(angle) * speed;
  out.z = uz * c * speed;
  return reachable;
}

/**
 * Samples the flight path from (x, y, z) with velocity v into `out` (xyz triplets) every `step`
 * seconds until `count` points or the path falls below `floorY`. Returns the number of points.
 */
export function sampleArc(
  x: number,
  y: number,
  z: number,
  vx: number,
  vy: number,
  vz: number,
  step: number,
  count: number,
  floorY: number,
  out: Float32Array,
  gravity = GRAVITY,
): number {
  let n = 0;
  for (let i = 0; i < count; i++) {
    const t = i * step;
    const py = y + vy * t - 0.5 * gravity * t * t;
    out[n * 3] = x + vx * t;
    out[n * 3 + 1] = py;
    out[n * 3 + 2] = z + vz * t;
    n++;
    if (py < floorY) break;
  }
  return n;
}
