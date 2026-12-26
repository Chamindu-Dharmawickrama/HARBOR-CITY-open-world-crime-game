import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { given } from '../../core/testing/known-bug';
import { loadRapier, type Rapier } from '../../physics/rapier';
import { CameraShake, SHAKE } from '../../rendering/camera/camera-shake';
import type { VehicleInstance } from '../../vehicles/vehicle-manager';
import { FeltForces } from '../felt-forces';
import { CollisionRig, type RigOptions } from './collision-rig';
import { KMH } from './scenarios';

let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

interface Pulse {
  strong: number;
  weak: number;
  seconds: number;
}

/** Somebody in the vehicle `ridden` (or on foot at the origin) with the camera behind them, looking along +Z. */
function feel(options: RigOptions = {}, amount = 1) {
  const rig = new CollisionRig(rapier, options);
  const { clock, bus } = rig.engine;
  const shake = new CameraShake();
  shake.amount = amount;
  const calm = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
  const camera = new THREE.PerspectiveCamera(62, 16 / 9);
  camera.quaternion.copy(calm);
  const pulses: Pulse[] = [];
  let ridden: VehicleInstance | null = null;
  const forces = new FeltForces({
    ...{ bus, shake, camera, player: 777 },
    ridden: () => ridden?.id ?? -1,
    where: () => ridden?.sim.body.translation() ?? { x: 0, y: 0, z: 0 },
    now: () => clock.time,
    vibrate: (strong, weak, seconds) => pulses.push({ strong, weak, seconds }),
  });
  const turn = new THREE.Euler(0, 0, 0, 'YXZ');
  const back = calm.clone().invert();
  const q = new THREE.Quaternion();
  /** Furthest the picture turned (rad), and the way it went first. */
  const seen = { pitch: 0, yaw: 0, roll: 0, first: { pitch: 0, roll: 0 } };
  const run = (seconds: number): void =>
    rig.run(seconds, () => {
      camera.quaternion.copy(calm);
      shake.apply(camera, clock.time);
      turn.setFromQuaternion(q.multiplyQuaternions(back, camera.quaternion), 'YXZ');
      seen.pitch = Math.max(seen.pitch, Math.abs(turn.x));
      seen.yaw = Math.max(seen.yaw, Math.abs(turn.y));
      seen.roll = Math.max(seen.roll, Math.abs(turn.z));
      if (Math.abs(turn.x) > 0.004) seen.first.pitch ||= Math.sign(turn.x);
      if (Math.abs(turn.z) > 0.004) seen.first.roll ||= Math.sign(turn.z);
    });
  const ride = (v: VehicleInstance): VehicleInstance => (ridden = v);
  return { rig, bus, forces, shake, pulses, seen, run, ride };
}

const wall = { at: [0, 2, 12.5], half: [10, 2, 0.5] } as const;
const { most } = SHAKE;

describe('REG-R07: crashes and blasts are felt', () => {
  it('a crash turns the picture, within its limit, and it comes to rest again', () => {
    const f = feel({ solids: [wall] });
    f.ride(f.rig.roll('meridian', { x: 0, z: 0 }, 60 * KMH));
    f.run(1.2);
    given(f.rig.eventsOf('vehicle:impact').length > 0, 'the car hits the wall');
    expect(f.seen.pitch).toBeGreaterThan(0.012);
    expect(f.seen.pitch).toBeLessThanOrEqual(most.pitch);
    expect(f.seen.yaw).toBeLessThanOrEqual(most.yaw);
    expect(f.seen.roll).toBeLessThanOrEqual(most.roll);
    // The car stops, the head goes on: the view nods down first.
    expect(f.seen.first.pitch).toBe(-1);
    f.run(1.5);
    Object.assign(f.seen, { pitch: 0, yaw: 0, roll: 0 });
    f.run(0.5);
    expect([f.seen.pitch, f.seen.yaw, f.seen.roll]).toEqual([0, 0, 0]);
  });

  it('the harder the crash, the more; a touch while parking is not felt', () => {
    const at = (kmh: number): number => {
      const f = feel({ solids: [wall] });
      f.ride(f.rig.roll('meridian', { x: 0, z: kmh < 10 ? 9.3 : 0 }, kmh * KMH));
      f.run(kmh < 10 ? 3 : 1.6);
      given(f.rig.eventsOf('vehicle:impact').length > 0, `the car touches the wall at ${kmh} km/h`);
      return f.seen.pitch;
    };
    expect(at(4)).toBe(0);
    const [slow, fast] = [at(25), at(80)];
    expect(slow).toBeGreaterThan(0.004);
    expect(fast).toBeGreaterThan(slow * 1.5);
  });

  it('a blast is felt less with every metre, on foot and at the wheel', () => {
    const at = (distance: number): number => {
      const f = feel();
      f.rig.combat.world.explosions.detonate({
        ...{ x: 0, y: 0.5, z: distance, radius: 9, damage: 0, weapon: 'grenade', attacker: -1 },
        ...{ faction: null, vehicles: true, effects: false },
      });
      f.run(1);
      return f.seen.pitch;
    };
    const [near, far, farther] = [at(4), at(18), at(80)];
    expect(near).toBeGreaterThan(0.015);
    expect(near).toBeLessThanOrEqual(most.pitch);
    expect(far).toBeGreaterThan(0.002);
    expect(far).toBeLessThan(near / 2);
    expect(farther).toBe(0);
  });

  it('switched off the picture stays still and the controller silent', () => {
    const f = feel({ solids: [wall] }, 0);
    f.forces.rumble.on = false;
    f.ride(f.rig.roll('meridian', { x: 0, z: 0 }, 80 * KMH));
    f.run(1.5);
    given(f.rig.eventsOf('vehicle:impact').length > 0, 'the car hits the wall');
    expect([f.seen.pitch, f.seen.yaw, f.seen.roll]).toEqual([0, 0, 0]);
    expect(f.pulses).toEqual([]);
  });

  it('no movement without a cause: driving, braking, bends, and the crash of somebody else', () => {
    const f = feel({ solids: [{ at: [40, 2, 12.5], half: [10, 2, 0.5] }] });
    const v = f.ride(f.rig.roll('brakker', { x: 0, z: 0 }, 70 * KMH));
    v.sim.controls.throttle = 1;
    f.run(1.5);
    v.sim.controls.steer = 0.6;
    f.run(1.5);
    v.sim.controls.throttle = 0;
    v.sim.controls.brake = 1;
    f.rig.roll('meridian', { x: 40, z: 0 }, 60 * KMH);
    f.run(3);
    given(f.rig.eventsOf('vehicle:impact').length > 0, 'the other car hits the wall');
    given(!f.rig.eventsOf('vehicle:impact').some((e) => e.data.vehicle === v.id), 'this one touches nothing');
    expect([f.seen.pitch, f.seen.yaw, f.seen.roll]).toEqual([0, 0, 0]);
    expect(f.pulses).toEqual([]);
  });

  it('a jump is not felt, also down from a kerb; a drop of 3 m is, and a hit by a car even more', () => {
    const f = feel();
    const land = (drop: number): number => {
      f.run(2);
      f.seen.pitch = 0;
      f.bus.emit('player:landed', { impactSpeed: Math.hypot(6.4, Math.sqrt(2 * 20 * drop)), damage: 0 });
      f.run(1);
      return f.seen.pitch;
    };
    expect([land(0), land(0.3)]).toEqual([0, 0]);
    const drop = land(3);
    expect(drop).toBeGreaterThan(0.004);
    f.seen.pitch = 0;
    const hit = { vehicle: 1, cause: 1, result: 'thrown', speed: 12, damage: 30, killed: false } as const;
    f.bus.emit('person:struck', { ...hit, person: 5, x: 0, y: 0.5, z: 1 });
    f.run(1);
    expect(f.seen.pitch).toBe(0);
    f.bus.emit('person:struck', { ...hit, person: 777, x: 0, y: 0.5, z: 1 });
    f.run(1);
    expect(f.seen.pitch).toBeGreaterThan(drop);
  });

  it('the controller shakes with it: hard and long in a crash, short with every own shot', () => {
    const f = feel({ solids: [wall] });
    const shot = { x: 0, y: 1.4, z: 0, weapon: 'pistol', loudness: 70 };
    f.bus.emit('combat:shot', { ...shot, shooter: 12 });
    f.run(0.1);
    expect(f.pulses).toEqual([]);
    f.bus.emit('combat:shot', { ...shot, shooter: 777 });
    f.run(0.5);
    expect(f.pulses).toHaveLength(1);
    expect(f.pulses[0].seconds).toBeLessThan(0.15);
    f.ride(f.rig.roll('meridian', { x: 0, z: 0 }, 70 * KMH));
    f.run(1);
    const hardest = f.pulses.reduce((a, b) => (b.strong > a.strong ? b : a));
    expect(hardest.strong).toBeGreaterThan(0.5);
    expect(hardest.strong).toBeLessThanOrEqual(1);
    expect(hardest.seconds).toBeGreaterThan(0.3);
  });
});
