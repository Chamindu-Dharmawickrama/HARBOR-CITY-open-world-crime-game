import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CameraShake, SHAKE } from './camera-shake';

/** How far the picture is turned at `now`, for a camera that looks north. */
function turned(shake: CameraShake, now: number, fov = 62): THREE.Euler {
  const camera = new THREE.PerspectiveCamera(fov, 16 / 9);
  shake.apply(camera, now);
  return new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ');
}

const north = new THREE.PerspectiveCamera();
/** Pushed back toward the viewer: a frontal crash, looking north. */
const BACK = [0, 0, 1] as const;

function blow(force: number, [x, y, z]: readonly [number, number, number] = BACK, amount = 1): CameraShake {
  const shake = new CameraShake();
  shake.amount = amount;
  shake.jolt(force, x, y, z, north, 10);
  return shake;
}

describe('CameraShake', () => {
  it('never goes beyond its limit, whatever the blow, and ends in rest', () => {
    for (const way of [BACK, [1, 0, 0], [-1, 1, 1], [0, 1, 0], [0, 0, 0]] as const) {
      const shake = blow(5, way);
      let most = 0;
      for (let t = 10; t < 12; t += 1 / 240) {
        const e = turned(shake, t);
        expect(Math.abs(e.x)).toBeLessThanOrEqual(SHAKE.most.pitch);
        expect(Math.abs(e.y)).toBeLessThanOrEqual(SHAKE.most.yaw);
        expect(Math.abs(e.z)).toBeLessThanOrEqual(SHAKE.most.roll);
        most = Math.max(most, Math.abs(e.x), Math.abs(e.y), Math.abs(e.z));
        if (t > 10 + SHAKE.lasts[1]) expect(Math.hypot(e.x, e.y, e.z)).toBe(0);
      }
      expect(most).toBeGreaterThan(0.008);
    }
  });

  it('the head stays behind: forward in a frontal crash, down on landing, over to the side that is hit', () => {
    const first = (way: readonly [number, number, number]): THREE.Euler => turned(blow(1, way), 10.06);
    expect(first(BACK).x).toBeLessThan(-0.01);
    expect(first([0, 0, -1]).x).toBeGreaterThan(0.01);
    expect(first([0, 1, 0]).x).toBeLessThan(-0.01);
    // Pushed to the right, the head goes to the left: the picture turns against the clock.
    expect(first([1, 0, 0]).z).toBeGreaterThan(0.01);
    expect(first([-1, 0, 0]).z).toBeLessThan(-0.01);
  });

  it('a light blow does not cut off what is left of a hard one; a harder one takes over', () => {
    const shake = blow(0.8);
    const before = turned(shake, 10.3).x;
    shake.jolt(0.2, ...BACK, north, 10.2);
    expect(turned(shake, 10.3).x).toBe(before);
    expect(shake.level(10.2)).toBeGreaterThan(0.5);
    shake.jolt(1, ...BACK, north, 10.25);
    expect(shake.level(10.25)).toBe(1);
  });

  it('follows the setting, and the zoom: through a scope it is not worse', () => {
    const at = (amount: number, fov?: number): number =>
      Math.abs(turned(blow(1, BACK, amount), 10.06, fov).x);
    expect(at(0)).toBe(0);
    expect(at(0.5)).toBeCloseTo(at(1) / 2, 4);
    expect(at(1, 12)).toBeLessThan(at(1) / 4);
    expect(at(1, 80)).toBeCloseTo(at(1), 6);
  });
});
