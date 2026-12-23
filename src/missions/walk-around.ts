/** Room kept between a person's middle and the car they walk around (m). */
const CLEARANCE = 0.5;
/** A path this close to the body cuts through it (m). */
const GRAZE = 0.25;

/**
 * Where to walk next to get from (px, pz) to (tx, tz) without walking through a car, everything in
 * the car's frame (x across, z along; its half width and half length). Writes the target itself
 * when the straight way is free, else the next corner of the shorter way round.
 */
export function walkAround(
  px: number,
  pz: number,
  tx: number,
  tz: number,
  halfWidth: number,
  halfLength: number,
  out: { x: number; z: number },
): void {
  out.x = tx;
  out.z = tz;
  if (!crossesBox(px, pz, tx, tz, halfWidth + GRAZE, halfLength + GRAZE)) return;
  const w = halfWidth + CLEARANCE;
  const l = halfLength + CLEARANCE;
  const side = px >= 0 ? 1 : -1;
  const goal = tx >= 0 ? 1 : -1;
  // Round the nose or the tail, whichever is shorter.
  const end = Math.abs(l - pz) + Math.abs(l - tz) <= Math.abs(l + pz) + Math.abs(l + tz) ? 1 : -1;
  // Along this side to the corner, then across to the other side's.
  if (side !== goal && pz * end >= l - 0.1) out.x = goal * w;
  else out.x = side * w;
  out.z = end * l;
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
