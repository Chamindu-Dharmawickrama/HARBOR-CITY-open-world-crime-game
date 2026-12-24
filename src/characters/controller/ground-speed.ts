/** How quickly the player gets going and stops (m/s²). Everybody else keeps `MOTOR.groundAccel`. */
export const PLAYER_PACE = {
  /** The first steps, up to a walk: whatever is pressed shows at once. */
  start: 26,
  /** Above `walk` (m/s) it takes effort to get faster. */
  run: 14,
  walk: 1.6,
  stop: 21,
} as const;

/** What the legs manage (m/s²) for somebody at (vx, vz) who wants to go (tx, tz). */
export function paceOf(vx: number, vz: number, tx: number, tz: number): number {
  const target = Math.hypot(tx, tz);
  if (target < 1e-3) return PLAYER_PACE.stop;
  const along = (vx * tx + vz * tz) / target;
  return along > PLAYER_PACE.walk && along < target ? PLAYER_PACE.run : PLAYER_PACE.start;
}

/** Moves the velocity toward (tx, tz) by at most `change` (m/s), the shortest way. */
export function approach(velocity: { x: number; z: number }, tx: number, tz: number, change: number): void {
  const dx = tx - velocity.x;
  const dz = tz - velocity.z;
  const left = Math.hypot(dx, dz);
  if (left < 1e-6) return;
  const k = Math.min(1, change / left);
  velocity.x += dx * k;
  velocity.z += dz * k;
}
