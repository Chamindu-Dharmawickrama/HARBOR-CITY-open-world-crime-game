/**
 * Gamepad lock-on: which target to lock (angle from the view centre, distance, threat) and which
 * one to switch to when the right stick is flicked. Pure; positions are world space.
 */

export const LOCK_ON = {
  /** Targets farther off-centre or farther away are never locked. */
  maxAngle: 0.62,
  maxDistance: 55,
  /** A flick of the right stick past this switches target (and must return below `rearm`). */
  flick: 0.75,
  rearm: 0.35,
  /** How much each factor counts. */
  angleWeight: 2.2,
  distanceWeight: 1,
  threatWeight: 1.4,
  hostileBonus: 0.8,
} as const;

export interface LockCandidate {
  x: number;
  y: number;
  z: number;
  /** 0..1: armed, shooting, fighting. */
  threat: number;
  hostile: boolean;
}

/**
 * Score of a candidate seen from the camera at c looking along unit f (higher is better), or −1
 * when it is outside the lock cone or range.
 */
export function lockScore(
  cx: number,
  cy: number,
  cz: number,
  fx: number,
  fy: number,
  fz: number,
  t: LockCandidate,
): number {
  const dx = t.x - cx;
  const dy = t.y - cy;
  const dz = t.z - cz;
  const d = Math.hypot(dx, dy, dz);
  if (d < 0.5 || d > LOCK_ON.maxDistance) return -1;
  const cos = (dx * fx + dy * fy + dz * fz) / d;
  const angle = Math.acos(Math.max(-1, Math.min(1, cos)));
  if (angle > LOCK_ON.maxAngle) return -1;
  return (
    (1 - angle / LOCK_ON.maxAngle) * LOCK_ON.angleWeight +
    (1 - d / LOCK_ON.maxDistance) * LOCK_ON.distanceWeight +
    t.threat * LOCK_ON.threatWeight +
    (t.hostile ? LOCK_ON.hostileBonus : 0)
  );
}

/** Index of the best candidate, or −1. */
export function pickLockTarget(
  cx: number,
  cy: number,
  cz: number,
  fx: number,
  fy: number,
  fz: number,
  candidates: readonly LockCandidate[],
): number {
  let best = -1;
  let bestScore = -1;
  for (let i = 0; i < candidates.length; i++) {
    const s = lockScore(cx, cy, cz, fx, fy, fz, candidates[i]);
    if (s > bestScore) {
      bestScore = s;
      best = i;
    }
  }
  return best;
}

/** Signed horizontal angle of a point from the view direction (+ = to the right). */
export function screenSide(cx: number, cz: number, fx: number, fz: number, x: number, z: number): number {
  const dx = x - cx;
  const dz = z - cz;
  // Right of f on the ground plane (−Z is north, y up): r = (−fz, fx).
  const right = -fz * dx + fx * dz;
  const ahead = fx * dx + fz * dz;
  return Math.atan2(right, ahead);
}

/**
 * Target to switch to from `current` on a flick toward `direction` (+1 right, −1 left): the
 * nearest candidate on that side of the current one, within the lock range. −1 if none.
 */
export function switchLockTarget(
  cx: number,
  cy: number,
  cz: number,
  fx: number,
  fy: number,
  fz: number,
  candidates: readonly LockCandidate[],
  current: number,
  direction: 1 | -1,
): number {
  const cur = candidates[current];
  if (!cur) return pickLockTarget(cx, cy, cz, fx, fy, fz, candidates);
  const base = screenSide(cx, cz, fx, fz, cur.x, cur.z);
  let best = -1;
  let bestDelta = Infinity;
  for (let i = 0; i < candidates.length; i++) {
    if (i === current) continue;
    const t = candidates[i];
    const d = Math.hypot(t.x - cx, t.y - cy, t.z - cz);
    if (d > LOCK_ON.maxDistance) continue;
    const delta = (screenSide(cx, cz, fx, fz, t.x, t.z) - base) * direction;
    if (delta <= 0.01 || delta > Math.PI * 0.75) continue;
    if (delta < bestDelta) {
      bestDelta = delta;
      best = i;
    }
  }
  return best;
}
