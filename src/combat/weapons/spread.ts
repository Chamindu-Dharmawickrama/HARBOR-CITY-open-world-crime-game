import { clamp01, DEG2RAD } from '../../core/math';
import type { Rng } from '../../core/rng';
import type { SpreadModel } from './weapon-def';

/** Stance and movement of the shooter when a shot leaves the barrel. */
export interface SpreadModifiers {
  aiming: boolean;
  /** Horizontal speed (m/s) and the speed counted as fully "moving" (run speed). */
  speed: number;
  runSpeed: number;
  crouched: boolean;
  airborne: boolean;
}

export function emptySpreadModifiers(): SpreadModifiers {
  return { aiming: false, speed: 0, runSpeed: 4.6, crouched: false, airborne: false };
}

/** Current cone half-angle in radians for a bloom value (deg) under the given modifiers. */
export function spreadAngle(model: SpreadModel, bloom: number, mods: SpreadModifiers): number {
  let deg = model.base + bloom;
  if (mods.aiming) deg *= model.aim;
  const moving = clamp01(mods.speed / Math.max(0.1, mods.runSpeed));
  deg *= 1 + (model.moving - 1) * moving;
  if (mods.crouched) deg *= model.crouch;
  if (mods.airborne) deg *= model.air;
  return deg * DEG2RAD;
}

/** Bloom after one more shot (deg). */
export function bloomAfterShot(model: SpreadModel, bloom: number): number {
  return Math.min(model.maxBloom, bloom + model.bloom);
}

/** Bloom after `dt` seconds of recovery (deg). */
export function recoverBloom(model: SpreadModel, bloom: number, dt: number): number {
  return Math.max(0, bloom - model.recovery * dt);
}

/**
 * A random direction inside a cone of half-angle `halfAngle` around the unit vector (dx, dy, dz),
 * uniformly distributed over the cone's cap (so the hit pattern is an even disc, not a centre spike).
 */
export function sampleCone(
  dx: number,
  dy: number,
  dz: number,
  halfAngle: number,
  rng: Rng,
  out: { x: number; y: number; z: number },
): void {
  if (halfAngle <= 0) {
    out.x = dx;
    out.y = dy;
    out.z = dz;
    return;
  }
  // Orthonormal basis around the direction.
  let ux: number;
  let uy: number;
  let uz: number;
  if (Math.abs(dy) < 0.99) {
    // u = normalize(up × d)
    ux = dz;
    uy = 0;
    uz = -dx;
  } else {
    ux = 0;
    uy = -dz;
    uz = dy;
  }
  const ul = Math.sqrt(ux * ux + uy * uy + uz * uz) || 1;
  ux /= ul;
  uy /= ul;
  uz /= ul;
  // v = d × u
  const vx = dy * uz - dz * uy;
  const vy = dz * ux - dx * uz;
  const vz = dx * uy - dy * ux;
  const cosMax = Math.cos(halfAngle);
  const cosT = 1 - rng.next() * (1 - cosMax);
  const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
  const phi = rng.next() * Math.PI * 2;
  const a = Math.cos(phi) * sinT;
  const b = Math.sin(phi) * sinT;
  out.x = dx * cosT + ux * a + vx * b;
  out.y = dy * cosT + uy * a + vy * b;
  out.z = dz * cosT + uz * a + vz * b;
}
