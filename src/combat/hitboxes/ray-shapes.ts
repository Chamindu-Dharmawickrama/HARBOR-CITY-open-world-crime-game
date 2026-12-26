/**
 * Ray and sphere tests against spheres and capsules (segment + radius). Pure, allocation-free;
 * rays take a unit direction. Return the entry distance along the ray, or −1 for a miss
 * (a ray starting inside the shape hits at 0).
 */

export function raySphere(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  cx: number,
  cy: number,
  cz: number,
  r: number,
): number {
  const lx = ox - cx;
  const ly = oy - cy;
  const lz = oz - cz;
  const b = lx * dx + ly * dy + lz * dz;
  const c = lx * lx + ly * ly + lz * lz - r * r;
  if (c <= 0) return 0;
  if (b > 0) return -1;
  const h = b * b - c;
  if (h < 0) return -1;
  return -b - Math.sqrt(h);
}

/** Ray vs capsule from (ax, ay, az) to (bx, by, bz) with radius r. */
export function rayCapsule(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  r: number,
): number {
  const bax = bx - ax;
  const bay = by - ay;
  const baz = bz - az;
  const oax = ox - ax;
  const oay = oy - ay;
  const oaz = oz - az;
  const baba = bax * bax + bay * bay + baz * baz;
  if (baba < 1e-12) return raySphere(ox, oy, oz, dx, dy, dz, ax, ay, az, r);
  // Inside the capsule already?
  const tSeg = Math.max(0, Math.min(1, (oax * bax + oay * bay + oaz * baz) / baba));
  const ix = ax + bax * tSeg - ox;
  const iy = ay + bay * tSeg - oy;
  const iz = az + baz * tSeg - oz;
  if (ix * ix + iy * iy + iz * iz <= r * r) return 0;
  const bard = bax * dx + bay * dy + baz * dz;
  const baoa = bax * oax + bay * oay + baz * oaz;
  const rdoa = dx * oax + dy * oay + dz * oaz;
  const oaoa = oax * oax + oay * oay + oaz * oaz;
  const a = baba - bard * bard;
  let best = -1;
  if (a > 1e-12) {
    const b = baba * rdoa - baoa * bard;
    const c = baba * oaoa - baoa * baoa - r * r * baba;
    const h = b * b - a * c;
    if (h >= 0) {
      const t = (-b - Math.sqrt(h)) / a;
      const y = baoa + t * bard;
      if (y > 0 && y < baba && t >= 0) return t;
    }
  }
  // End caps.
  const ta = raySphere(ox, oy, oz, dx, dy, dz, ax, ay, az, r);
  const tb = raySphere(ox, oy, oz, dx, dy, dz, bx, by, bz, r);
  if (ta >= 0) best = ta;
  if (tb >= 0 && (best < 0 || tb < best)) best = tb;
  return best;
}

/**
 * Distance along a ray to a wheel: a cylinder about the x axis at the origin, with radius `r` and half its width `w`;
 * −1 if it misses. A ray that starts inside meets it at once.
 */
export function rayWheel(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  r: number,
  w: number,
): number {
  // Between the two sides of the wheel …
  let enter = 0;
  let leave = Infinity;
  if (Math.abs(dx) < 1e-9) {
    if (Math.abs(ox) > w) return -1;
  } else {
    const a = (-w - ox) / dx;
    const b = (w - ox) / dx;
    enter = Math.max(0, Math.min(a, b));
    leave = Math.max(a, b);
  }
  // … and inside its rim.
  const a = dy * dy + dz * dz;
  const b = oy * dy + oz * dz;
  const c = oy * oy + oz * oz - r * r;
  if (a < 1e-12) {
    if (c > 0) return -1;
  } else {
    const h = b * b - a * c;
    if (h < 0) return -1;
    const root = Math.sqrt(h);
    enter = Math.max(enter, (-b - root) / a);
    leave = Math.min(leave, (-b + root) / a);
  }
  return leave >= enter ? enter : -1;
}

/** Squared distance from point p to segment a–b. */
export function pointSegmentDistanceSq(
  px: number,
  py: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const len2 = abx * abx + aby * aby + abz * abz;
  const t =
    len2 > 1e-12 ? Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby + (pz - az) * abz) / len2)) : 0;
  const x = ax + abx * t - px;
  const y = ay + aby * t - py;
  const z = az + abz * t - pz;
  return x * x + y * y + z * z;
}

/** True if a sphere (centre c, radius rs) touches a capsule a–b of radius rc. */
export function sphereCapsuleOverlap(
  cx: number,
  cy: number,
  cz: number,
  rs: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  rc: number,
): boolean {
  const r = rs + rc;
  return pointSegmentDistanceSq(cx, cy, cz, ax, ay, az, bx, by, bz) <= r * r;
}
