import type { VehicleControls } from '../vehicles/sim/vehicle-controls';

export const BOAT_PILOT = {
  /** A waypoint counts as reached within this distance (m); the goal a little closer. */
  reach: 18,
  arrive: 10,
  /** Steering gain on the heading error (rad → full lock at ≈ 0.55 rad). */
  turnGain: 1.8,
  /** Slows down this far from the final goal (m). */
  slowRadius: 45,
  /** Sharp turns: speed is cut by up to this share at a right angle off the heading. */
  turnSlow: 0.55,
} as const;

/**
 * Steers a boat toward (gx, gz) at up to `maxSpeed` m/s, from its position, forward unit vector
 * (fx, fz) and speed: rudder from the heading error, thrust to hold the speed (less in sharp turns
 * and near the final goal), reverse thrust to slow down. Returns true once the point is reached.
 * Pure (fills `out`), so it is unit-tested without physics.
 */
export function pilotBoat(
  x: number,
  z: number,
  fx: number,
  fz: number,
  speed: number,
  gx: number,
  gz: number,
  maxSpeed: number,
  final: boolean,
  out: VehicleControls,
): boolean {
  const dx = gx - x;
  const dz = gz - z;
  const d = Math.hypot(dx, dz);
  out.handbrake = false;
  out.allowReverse = false;
  if (d < (final ? BOAT_PILOT.arrive : BOAT_PILOT.reach)) {
    if (final) {
      out.throttle = 0;
      out.steer = 0;
      out.brake = speed > 1.5 ? 0.5 : 0;
    }
    return true;
  }
  const ahead = dx * fx + dz * fz;
  const left = dx * fz - dz * fx;
  // + = the goal lies to the left; steer + turns right.
  const angle = Math.atan2(left, ahead);
  out.steer = Math.max(-1, Math.min(1, -angle * BOAT_PILOT.turnGain));
  let want = maxSpeed * (1 - BOAT_PILOT.turnSlow * Math.min(1, Math.abs(angle) / (Math.PI / 2)));
  if (final) want = Math.min(want, Math.max(3, (d / BOAT_PILOT.slowRadius) * maxSpeed));
  if (speed < want) {
    out.throttle = Math.max(0.25, Math.min(1, (want - speed) * 0.4 + 0.35));
    out.brake = 0;
  } else {
    out.throttle = 0;
    out.brake = speed > want + 3 ? 0.4 : 0;
  }
  return false;
}
