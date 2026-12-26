import type * as THREE from 'three';
import type { EventBus, GameEvents } from '../core/events';
import { Rumble, type Vibrate } from '../core/input/rumble';
import { clamp } from '../core/math';
import type { CameraShake } from '../rendering/camera/camera-shake';

/** How strongly the player feels what happens to them, each as a share (0 … 1) of the worst. */
export const FELT = {
  /** A crash, by the change of speed of the vehicle (km/h): nothing up to the first, all of it from the second on. */
  crash: [6, 75],
  /** A blast is felt this many times as far as it does harm. */
  blastReach: 5,
  /** Landing on their feet (m/s): a jump (6.4) is nothing, also down from a kerb; a drop from 2 m on is felt. */
  fall: [9, 20],
  /** Hit by a vehicle. */
  struck: { nudged: 0.15, stumbles: 0.45, thrown: 0.9 },
  /** A blow has at least this strength, if it is felt at all. */
  least: 0.12,
  /** Vibration (s): of the weakest and the strongest blow, of a wound, of an own shot. */
  shakes: [0.12, 0.6],
  wound: 0.14,
  shot: 0.07,
  /** Health lost at once that is felt as strongly as it gets. */
  wounded: 40,
  /** Loudness (m) of the weapon that is felt most. */
  loudest: 220,
} as const;

/** How far `value` is between the two limits, as the strength of a blow. */
function strength(value: number, [from, full]: readonly [number, number]): number {
  if (value <= from) return 0;
  return FELT.least + (1 - FELT.least) * clamp((value - from) / (full - from), 0, 1) ** 0.8;
}

export const crashForce = (kmh: number): number => strength(kmh, FELT.crash);
export const fallForce = (speed: number): number => strength(speed, FELT.fall);
export const blastForce = (distance: number, radius: number): number =>
  clamp(1 - distance / (radius * FELT.blastReach), 0, 1) ** 2;

export interface FeltForcesDeps {
  readonly bus: EventBus<GameEvents>;
  readonly shake: CameraShake;
  readonly camera: THREE.Camera;
  /** The player's entity, the vehicle they sit in (−1: none), and where they are. */
  readonly player: number;
  readonly ridden: () => number;
  readonly where: () => { readonly x: number; readonly y: number; readonly z: number };
  /** Simulated seconds. */
  readonly now: () => number;
  readonly vibrate: Vibrate;
}

/**
 * Lets the player feel the forces that act on them: crashes of their vehicle, blasts, vehicles that hit them, hard
 * landings (picture and controller), wounds and their own shots (controller only: a moving picture would spoil the aim).
 * Nothing else moves the picture.
 */
export class FeltForces {
  readonly rumble: Rumble;
  readonly shake: CameraShake;

  constructor(private readonly deps: FeltForcesDeps) {
    this.shake = deps.shake;
    this.rumble = new Rumble(deps.vibrate);
    const { bus, player } = deps;
    bus.on('vehicle:impact', (e) => {
      if (e.vehicle === deps.ridden()) this.blow(crashForce(e.dv * 3.6), e.nx, e.ny, e.nz);
    });
    bus.on('combat:explosion', (e) => {
      const { x, y, z } = deps.where();
      const [dx, dy, dz] = [x - e.x, y - e.y, z - e.z];
      this.blow(blastForce(Math.hypot(dx, dy, dz), e.radius), dx, dy, dz);
    });
    bus.on('person:struck', (e) => {
      if (e.person !== player) return;
      const { x, y, z } = deps.where();
      this.blow(FELT.struck[e.result], x - e.x, y - e.y, z - e.z);
    });
    bus.on('player:landed', ({ impactSpeed }) => this.blow(fallForce(impactSpeed), 0, 1, 0));
    bus.on('player:damaged', ({ amount }) => {
      const force = clamp(amount / FELT.wounded, 0.2, 0.8);
      this.rumble.pulse(force * 0.6, force, FELT.wound, deps.now());
    });
    bus.on('combat:shot', ({ shooter, loudness }) => {
      if (shooter === player)
        this.rumble.pulse(0, clamp(loudness / FELT.loudest, 0.2, 0.7), FELT.shot, deps.now());
    });
  }

  private blow(force: number, x: number, y: number, z: number): void {
    if (force <= 0) return;
    const now = this.deps.now();
    this.deps.shake.jolt(force, x, y, z, this.deps.camera, now);
    const [shortest, longest] = FELT.shakes;
    this.rumble.pulse(force, force * 0.6, shortest + (longest - shortest) * force, now);
  }
}
