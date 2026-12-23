import { describe, expect, it } from 'vitest';
import { ALL_VEHICLES } from '../content/vehicles';
import type { VehicleDef } from './vehicle-def';
import { createWayOut, wayOutOf, willHit } from './way-out';

const sedan = ALL_VEHICLES.find((v) => v.id === 'meridian') as VehicleDef;
const half = sedan.width / 2;
const front = sedan.length - sedan.rearOverhang - sedan.wheelbase / 2;
const rear = front - sedan.length;
const upright = { x: 0, y: 0, z: 0, w: 1 };
const origin = { x: 0, y: 0, z: 0 };
const out = createWayOut();
const R = 0.28;

const test = (x: number, y: number, z: number, q = upright, at = origin): boolean =>
  wayOutOf(sedan, at, q, x, y, z, 1.8, R, out);

describe('the way out of a vehicle', () => {
  it('nobody beside it has to move', () => {
    expect(test(half + R + 0.01, 0, 0)).toBe(false);
    expect(test(0, 0, front + R + 0.01)).toBe(false);
    expect(test(0, 0, rear - R - 0.01)).toBe(false);
  });

  it('leads out through the nearest side', () => {
    expect(test(half + 0.1, 0, 0.4)).toBe(true);
    expect([out.nx, out.nz]).toEqual([1, 0]);
    expect(out.depth).toBeCloseTo(R - 0.1, 3);
    expect(test(-half + 0.2, 0, 0.4)).toBe(true);
    expect(out.nx).toBeCloseTo(-1, 5);
    expect(out.depth).toBeCloseTo(R + 0.2, 3);
    expect(test(0.1, 0, front - 0.1)).toBe(true);
    expect(out.nz).toBeCloseTo(1, 5);
    expect(out.depth).toBeCloseTo(R + 0.1, 3);
  });

  it('that way really is out, wherever they stand and however the vehicle is turned', () => {
    for (let yaw = 0; yaw < 6; yaw += 0.7) {
      const q = { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
      const at = { x: 12, y: 3, z: -7 };
      for (let x = -3; x <= 3; x += 0.25)
        for (let z = -3; z <= 3; z += 0.25) {
          if (!test(at.x + x, 3, at.z + z, q, at)) continue;
          expect(Math.hypot(out.nx, out.nz)).toBeCloseTo(1, 5);
          const d = out.depth + 0.001;
          expect(test(at.x + x + out.nx * d, 3, at.z + z + out.nz * d, q, at), `${x}, ${z}`).toBe(false);
        }
    }
  });

  it('people on the roof and on the hood stay there', () => {
    expect(test(0, sedan.height + 0.05, 0)).toBe(false);
    const hood = sedan.clearance + (sedan.height - sedan.clearance) / 2;
    expect(test(0, hood + 0.05, front - 0.4)).toBe(false);
  });

  it('works for a vehicle on its side', () => {
    // Rolled 90° about its length, lying on its left side: its floor and roof are walls now.
    const q = { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 };
    const at = { x: 0, y: half, z: 0 };
    expect(test(-0.4, 0, 0.3, q, at)).toBe(true);
    expect(Math.abs(out.nx)).toBeCloseTo(1, 3);
    expect(test(-sedan.height - R - 0.02, 0, 0.3, q, at)).toBe(false);
    expect(test(R + 0.02, 0, 0.3, q, at)).toBe(false);
  });
});

describe('running into somebody within a step', () => {
  const DT = 1 / 60;
  const drive = (vx: number, vz: number, x: number, z: number, y = 0): boolean =>
    willHit(sedan, origin, upright, { x: vx, y: 0, z: vz }, x, y, z, 1.8, R, DT, out);

  it('with the nose, with the tail in reverse, with the side in a slide', () => {
    expect(drive(0, 30, 0.3, front + R + 0.4)).toBe(true);
    expect([out.nx, out.nz]).toEqual([0, 1]);
    expect(out.z).toBeCloseTo(front + 0.4, 3);
    expect(drive(0, -10, 0, rear - R - 0.1)).toBe(true);
    expect(out.nz).toBeCloseTo(-1, 5);
    expect(drive(-10, 5, -half - R - 0.1, 0.5)).toBe(true);
    expect(out.nx).toBeCloseTo(-1, 5);
  });

  it('not when they stand farther away, beside its path, or behind it', () => {
    expect(drive(0, 30, 0, front + R + 0.6)).toBe(false);
    expect(drive(0, 30, half + R + 0.02, 0)).toBe(false);
    expect(drive(0, 30, half + R + 0.02, front + 0.4)).toBe(false);
    expect(drive(0, 30, 0, rear - R - 0.05)).toBe(false);
  });

  it('not when they stand on its roof', () => {
    expect(drive(0, 30, 0, -0.4, sedan.height + 0.05)).toBe(false);
  });
});
