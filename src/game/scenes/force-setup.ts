import * as THREE from 'three';
import { CameraShake } from '../../rendering/camera/camera-shake';
import type { PlayerVehicleController } from '../../vehicles/player/player-vehicle-controller';
import type { Engine } from '../engine';
import { FeltForces } from '../felt-forces';
import type { PlayerHandle } from './player-setup';

/**
 * Crashes and blasts move the picture and the controller. Set up before the driving: a crash that throws the player
 * off a motorbike must be felt before they have left it. `driving` answers once that is there.
 */
export function setupForces(
  engine: Engine,
  handle: PlayerHandle,
  driving: () => PlayerVehicleController | null,
): FeltForces {
  const { bus, clock, gfx, input, probes } = engine;
  const { player } = handle;
  const shake = new CameraShake();
  handle.camera.shake = shake;
  const right = new THREE.Vector3();
  let pulses = 0;
  const forces = new FeltForces({
    bus,
    shake,
    camera: gfx.camera,
    player: handle.entity,
    ridden: () => (player.seated ? (driving()?.vehicle?.id ?? -1) : -1),
    where: () => player.motor.position,
    now: () => clock.time,
    vibrate: (strong, weak, seconds) => {
      pulses++;
      input.vibrate(strong, weak, seconds);
    },
  });
  bus.on('game:pauseChanged', ({ paused }) => {
    if (paused) forces.rumble.stop();
  });
  probes.register('forces', () => ({
    blows: shake.blows,
    pulses,
    /** How far the shake turns the picture, and how far the horizon is from level (degrees). */
    shaken: THREE.MathUtils.radToDeg(shake.turned),
    horizon: THREE.MathUtils.radToDeg(Math.asin(right.set(1, 0, 0).applyQuaternion(gfx.camera.quaternion).y)),
  }));
  return forces;
}
