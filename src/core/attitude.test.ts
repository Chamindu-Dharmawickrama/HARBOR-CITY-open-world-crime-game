import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { attitudeOf, headingOf, reachOf, standingOn, supportOf, upOf } from './attitude';

const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);

/** Heading, then roll about the car's length, then pitch about its width (degrees). */
function lie(yaw: number, roll: number, pitch = 0): THREE.Quaternion {
  const d = Math.PI / 180;
  return new THREE.Quaternion()
    .setFromAxisAngle(Y, yaw * d)
    .multiply(new THREE.Quaternion().setFromAxisAngle(X, pitch * d))
    .multiply(new THREE.Quaternion().setFromAxisAngle(Z, roll * d));
}

const apart = (a: number, b: number): number => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

describe('attitude', () => {
  it('names how a vehicle lies', () => {
    expect(attitudeOf(lie(30, 0))).toBe('wheels');
    expect(attitudeOf(lie(30, 40, 20))).toBe('wheels');
    expect(attitudeOf(lie(30, 90))).toBe('side');
    expect(attitudeOf(lie(-120, -75))).toBe('side');
    expect(attitudeOf(lie(200, 180))).toBe('roof');
    expect(attitudeOf(lie(10, 150))).toBe('roof');
    expect(attitudeOf(lie(10, 0, 90))).toBe('end');
    expect(attitudeOf(lie(10, 0, -80))).toBe('end');
  });

  it('reads the heading however the vehicle lies', () => {
    for (const yaw of [-170, -90, -35, 0, 60, 135]) {
      const want = (yaw * Math.PI) / 180;
      for (const roll of [0, 45, 90, 135, 180, -90, -160])
        expect(apart(headingOf(lie(yaw, roll)), want), `yaw ${yaw} roll ${roll}`).toBeLessThan(1e-6);
      // On its nose or tail: where it points once it has dropped back onto its wheels.
      expect(apart(headingOf(lie(yaw, 0, 90)), want), `yaw ${yaw} nose down`).toBeLessThan(1e-6);
      expect(apart(headingOf(lie(yaw, 0, -90)), want), `yaw ${yaw} tail down`).toBeLessThan(1e-6);
    }
  });

  it('the old upright-only formula is wrong for a car on its roof', () => {
    const q = lie(60, 180, 5);
    expect(apart(2 * Math.atan2(q.y, q.w), Math.PI / 3)).toBeGreaterThan(1);
  });

  it('measures how high and how wide a turned box is', () => {
    expect(supportOf(lie(20, 0), 0.9, 0.7, 2.3)).toBeCloseTo(0.7);
    expect(supportOf(lie(20, 180), 0.9, 0.7, 2.3)).toBeCloseTo(0.7);
    expect(supportOf(lie(20, 90), 0.9, 0.7, 2.3)).toBeCloseTo(0.9);
    expect(supportOf(lie(20, 0, 90), 0.9, 0.7, 2.3)).toBeCloseTo(2.3);
    expect(supportOf(lie(20, 45), 0.9, 0.7, 2.3)).toBeCloseTo((0.9 + 0.7) * Math.SQRT1_2);
    // Along the car's length and across it, upright and on its side.
    expect(reachOf(lie(0, 0), 0.9, 0.7, 2.3, 0, 1)).toBeCloseTo(2.3);
    expect(reachOf(lie(0, 0), 0.9, 0.7, 2.3, 1, 0)).toBeCloseTo(0.9);
    expect(reachOf(lie(0, 90), 0.9, 0.7, 2.3, 1, 0)).toBeCloseTo(0.7);
    expect(reachOf(lie(90, 0), 0.9, 0.7, 2.3, 1, 0)).toBeCloseTo(2.3);
  });

  it('stands a vehicle on sloping ground, facing its heading', () => {
    const out = { x: 0, y: 0, z: 0, w: 1 };
    for (const yaw of [-2.8, -1, 0, 0.7, 2.2, Math.PI]) {
      for (const [sx, sz] of [
        [0, 0],
        [0.3, 0],
        [-0.2, 0.25],
      ] as const) {
        const n = new THREE.Vector3(sx, 1, sz).normalize();
        standingOn(yaw, n.x, n.y, n.z, out);
        const q = new THREE.Quaternion(out.x, out.y, out.z, out.w);
        expect(q.length()).toBeCloseTo(1, 6);
        expect(new THREE.Vector3(0, 1, 0).applyQuaternion(q).distanceTo(n)).toBeLessThan(1e-6);
        expect(apart(headingOf(out), yaw)).toBeLessThan(0.08);
        expect(upOf(out)).toBeCloseTo(n.y, 6);
      }
    }
  });
});
