import { describe, expect, it } from 'vitest';
import {
  LOCK_ON,
  lockScore,
  pickLockTarget,
  screenSide,
  switchLockTarget,
  type LockCandidate,
} from './lock-on';

const at = (x: number, z: number, threat = 0, hostile = false): LockCandidate => ({
  x,
  y: 1.3,
  z,
  threat,
  hostile,
});

// Camera at the origin looking north (−Z).
const C = [0, 1.3, 0] as const;
const F = [0, 0, -1] as const;

describe('lock-on', () => {
  it('scores centred, near and threatening targets higher; ignores ones out of the cone or range', () => {
    const centred = lockScore(...C, ...F, at(0, -10));
    const offset = lockScore(...C, ...F, at(4, -10));
    const far = lockScore(...C, ...F, at(0, -40));
    expect(centred).toBeGreaterThan(offset);
    expect(centred).toBeGreaterThan(far);
    expect(lockScore(...C, ...F, at(4, -10, 1, true))).toBeGreaterThan(centred);
    expect(lockScore(...C, ...F, at(10, -5))).toBe(-1); // ≈ 63° off
    expect(lockScore(...C, ...F, at(0, -(LOCK_ON.maxDistance + 5)))).toBe(-1);
    expect(lockScore(...C, ...F, at(0, 8))).toBe(-1); // behind
  });

  it('picks the best candidate', () => {
    const list = [at(-3, -12), at(0.5, -9), at(9, -4)];
    expect(pickLockTarget(...C, ...F, list)).toBe(1);
    expect(pickLockTarget(...C, ...F, [at(0, 9)])).toBe(-1);
  });

  it('screen side is + to the right of the view', () => {
    expect(screenSide(0, 0, 0, -1, 3, -10)).toBeGreaterThan(0);
    expect(screenSide(0, 0, 0, -1, -3, -10)).toBeLessThan(0);
    // Looking east (+X): south (+Z) is to the right.
    expect(screenSide(0, 0, 1, 0, 10, 3)).toBeGreaterThan(0);
  });

  it('a flick switches to the nearest target on that side', () => {
    const list = [at(-6, -10), at(0, -10), at(3, -10), at(8, -10)];
    expect(switchLockTarget(...C, ...F, list, 1, 1)).toBe(2);
    expect(switchLockTarget(...C, ...F, list, 2, 1)).toBe(3);
    expect(switchLockTarget(...C, ...F, list, 1, -1)).toBe(0);
    expect(switchLockTarget(...C, ...F, list, 0, -1)).toBe(-1);
  });
});
