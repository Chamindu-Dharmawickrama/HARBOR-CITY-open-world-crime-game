import { describe, expect, it } from 'vitest';
import { DRIVE_INPUT, DriveInputShaper, type DriveInputRaw } from './drive-input';

const DT = 1 / 60;

function run(
  shaper: DriveInputShaper,
  raw: DriveInputRaw,
  analog: boolean,
  speed: number,
  seconds: number,
): void {
  for (let t = 0; t < seconds - 1e-9; t += DT) shaper.update(raw, analog, speed, DT);
}

/** Seconds until the shaped steering first reaches `value` (Infinity if it never does). */
function timeTo(shaper: DriveInputShaper, raw: DriveInputRaw, speed: number, value: number): number {
  for (let t = DT; t < 3; t += DT) {
    shaper.update(raw, false, speed, DT);
    if (Math.abs(shaper.steer - value) < 1e-6) return t;
  }
  return Infinity;
}

describe('DriveInputShaper — keyboard', () => {
  it('ramps to full lock, slower at speed', () => {
    const slow = timeTo(new DriveInputShaper(), { steer: 1, throttle: 0, brake: 0 }, 0, 1);
    const fast = timeTo(new DriveInputShaper(), { steer: 1, throttle: 0, brake: 0 }, 50, 1);
    expect(slow).toBeCloseTo(DRIVE_INPUT.steerInSlow, 1);
    expect(fast).toBeCloseTo(DRIVE_INPUT.steerInFast, 1);
    expect(fast).toBeGreaterThan(slow * 2);
  });

  it('a short tap at speed is a small correction, not full lock', () => {
    const s = new DriveInputShaper();
    run(s, { steer: 1, throttle: 0, brake: 0 }, false, 40, 0.1);
    expect(s.steer).toBeGreaterThan(0.1);
    expect(s.steer).toBeLessThan(0.3);
  });

  it('returns to centre quicker than it turns in, also when reversed through centre', () => {
    const s = new DriveInputShaper();
    run(s, { steer: 1, throttle: 0, brake: 0 }, false, 0, 1);
    expect(s.steer).toBe(1);
    const back = timeTo(s, { steer: 0, throttle: 0, brake: 0 }, 0, 0);
    expect(back).toBeLessThan(DRIVE_INPUT.steerInSlow);
    run(s, { steer: 1, throttle: 0, brake: 0 }, false, 0, 1);
    // Full right to full left: return time to centre + turn-in time out the other side.
    const across = timeTo(s, { steer: -1, throttle: 0, brake: 0 }, 0, -1);
    expect(across).toBeCloseTo(DRIVE_INPUT.steerOutSlow + DRIVE_INPUT.steerInSlow, 1);
  });

  it('the accelerator rises over a few frames, releases and brakes at once', () => {
    const s = new DriveInputShaper();
    s.update({ steer: 0, throttle: 1, brake: 0 }, false, 0, DT);
    expect(s.throttle).toBeGreaterThan(0);
    expect(s.throttle).toBeLessThan(0.3);
    run(s, { steer: 0, throttle: 1, brake: 0 }, false, 0, DRIVE_INPUT.throttleRise);
    expect(s.throttle).toBe(1);
    s.update({ steer: 0, throttle: 0, brake: 1 }, false, 0, DT);
    expect(s.throttle).toBe(0);
    expect(s.brake).toBe(1);
  });
});

describe('DriveInputShaper — stick', () => {
  it('follows the stick quickly, linear when slow and finer near centre when fast', () => {
    const slow = new DriveInputShaper();
    run(slow, { steer: 0.5, throttle: 0.4, brake: 0 }, true, 0, 0.5);
    expect(slow.steer).toBeCloseTo(0.5, 2);
    expect(slow.throttle).toBe(0.4);
    const fast = new DriveInputShaper();
    run(fast, { steer: 0.5, throttle: 0, brake: 0 }, true, 60, 0.5);
    expect(fast.steer).toBeCloseTo(Math.pow(0.5, DRIVE_INPUT.stickCurveFast), 2);
    run(fast, { steer: -1, throttle: 0, brake: 0 }, true, 60, 0.5);
    expect(fast.steer).toBeCloseTo(-1, 2);
  });
});
