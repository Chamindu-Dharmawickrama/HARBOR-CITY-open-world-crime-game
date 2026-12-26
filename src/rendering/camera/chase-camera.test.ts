import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ChaseCamera, type ChaseMode, type ChaseTarget } from './chase-camera';
import { OrbitCamera, type CameraCollision } from './orbit-camera';

const DT = 1 / 60;
const open: CameraCollision = { ignore: null, sweep: (_ox, _oy, _oz, _dx, _dy, _dz, _r, max) => max };
/** Flat ground at height 0. */
const ground: CameraCollision = {
  ignore: null,
  sweep: (_ox, oy, _oz, _dx, dy, _dz, radius, max) =>
    dy >= 0 ? max : Math.max(0, Math.min(max, (oy - radius) / -dy)),
};

/** A sedan heading for +Z, rolled to the right (rad), at walking pace. */
function sedan(roll = 0, height = 0): ChaseTarget {
  return {
    position: new THREE.Vector3(0, height, 0),
    quaternion: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), roll),
    speed: 3,
    length: 4.6,
    height: 1.45,
    eye: new THREE.Vector3(0.36, 1.1, 0.1),
  };
}

function look(mode: ChaseMode, target: ChaseTarget, tilt: boolean, collision = open) {
  const camera = new THREE.PerspectiveCamera(62, 16 / 9);
  const chase = new ChaseCamera(camera, collision);
  chase.mode = mode;
  chase.tilt = tilt;
  for (let i = 0; i < 60; i++) chase.update(target, 0, 0, DT);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
  const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  return { camera, chase, up, forward };
}

describe('ChaseCamera', () => {
  it('REG-R07: the views from the bonnet and the seat lean with the car, also in a rollover', () => {
    for (const mode of ['hood', 'interior'] as const) {
      for (const roll of [0.08, -0.08, 1.5, Math.PI, -2.4]) {
        const target = sedan(roll);
        const { up, forward } = look(mode, target, true);
        const roof = new THREE.Vector3(0, 1, 0).applyQuaternion(target.quaternion);
        expect(up.angleTo(roof), `${mode} ${roll}`).toBeLessThan(1e-3);
        expect(forward.z).toBeCloseTo(1, 5);
      }
      // Switched off, the horizon is level as before.
      expect(look(mode, sedan(0.3), false).up.y).toBeCloseTo(1, 5);
    }
    // From behind it always is.
    expect(look('near', sedan(1.2), true).up.x).toBeCloseTo(0, 5);
  });

  it('level on the road, the leaning view is the one there was before', () => {
    const nose = sedan();
    nose.quaternion.setFromEuler(new THREE.Euler(-0.1, 0.7, 0, 'YXZ'));
    for (const mode of ['hood', 'interior'] as const) {
      const leaning = look(mode, nose, true).camera.quaternion;
      expect(leaning.angleTo(look(mode, nose, false).camera.quaternion)).toBeLessThan(1e-3);
    }
  });

  it('the bonnet view stays out of the ground when the car lies on its roof', () => {
    // On its roof, the origin (between the wheels) is on top.
    const { camera } = look('hood', sedan(Math.PI, 1.45), true, ground);
    expect(camera.position.y).toBeGreaterThan(0.19);
    expect(look('hood', sedan(0), true, ground).camera.position.y).toBeCloseTo(1.6, 5);
  });

  it('the field of view is the one of the setting, wider at speed; aiming on foot narrows it by the same share', () => {
    const at = (fieldOfView: number, speed: number): number => {
      const camera = new THREE.PerspectiveCamera(62, 16 / 9);
      const chase = new ChaseCamera(camera, open);
      chase.fieldOfView = fieldOfView;
      chase.update({ ...sedan(), speed }, 0, 0, DT);
      return camera.fov;
    };
    expect([at(62, 3), at(80, 3)]).toEqual([62, 80]);
    expect(at(80, 40) - at(80, 3)).toBeCloseTo(at(62, 40) - at(62, 3), 5);
    const walk = (fieldOfView: number, aiming: boolean): number => {
      const camera = new THREE.PerspectiveCamera(62, 16 / 9);
      const orbit = new OrbitCamera(camera, open);
      orbit.fieldOfView = fieldOfView;
      orbit.aiming = aiming;
      const person = { x: 0, y: 0, z: 0, height: 1.8, heading: 0, speed: 0 };
      for (let i = 0; i < 60; i++) orbit.update(person, 0, 0, DT);
      return camera.fov;
    };
    expect(walk(80, false)).toBeCloseTo(80, 3);
    expect(walk(80, true) / 80).toBeCloseTo(walk(62, true) / 62, 5);
  });
});
