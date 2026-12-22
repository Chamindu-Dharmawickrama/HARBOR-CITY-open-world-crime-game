import { describe, expect, it } from 'vitest';
import {
  approach,
  dialMaxFor,
  dialPoint,
  gaugeAngle,
  ignitionSweep,
  IGNITION_SWEEP,
  revScaleFor,
  speedScale,
} from './gauge-scale';

describe('gauge scales', () => {
  it('prints a dial with headroom above the top speed, on a 20 km/h step', () => {
    expect(dialMaxFor(85)).toBe(120);
    expect(dialMaxFor(190)).toBe(240);
    expect(dialMaxFor(200)).toBe(240);
    expect(dialMaxFor(250)).toBe(300);
    expect(dialMaxFor(400)).toBe(360);
    for (const top of [60, 120, 175, 233, 290]) {
      const max = dialMaxFor(top);
      expect(max % 20).toBe(0);
      expect(max).toBeGreaterThan(top);
    }
  });

  it('keeps the numbers readable on fast dials', () => {
    expect(speedScale(140)).toEqual({ max: 140, major: 20, minor: 5, label: 20 });
    expect(speedScale(240).label).toBe(20);
    expect(speedScale(320).label).toBe(40);
    // At most 14 numbers round the dial.
    for (const max of [120, 200, 260, 300, 360]) {
      const s = speedScale(max);
      expect(max / s.label + 1).toBeLessThanOrEqual(14);
    }
  });

  it('puts the redline a little below a whole-thousand full scale', () => {
    const s = revScaleFor(6500);
    expect(s.max).toBe(8000);
    expect(s.redFrom).toBeCloseTo(0.8125);
    expect(revScaleFor(9000).max).toBe(10000);
    expect(revScaleFor(1500).max).toBe(4000);
  });

  it('maps 0..1 to the 7:30 → 4:30 sweep and pins the needle at the stops', () => {
    expect(gaugeAngle(0)).toBe(-135);
    expect(gaugeAngle(0.5)).toBe(0);
    expect(gaugeAngle(1)).toBe(135);
    expect(gaugeAngle(1.4)).toBe(135);
    expect(gaugeAngle(-0.2)).toBe(-135);
    const top = dialPoint(10, 0);
    expect(top.x).toBeCloseTo(0);
    expect(top.y).toBeCloseTo(-10);
    const right = dialPoint(10, 90);
    expect(right.x).toBeCloseTo(10);
    expect(right.y).toBeCloseTo(0);
  });

  it('moves the needle the same way whatever the frame rate', () => {
    let fast = 0;
    for (let i = 0; i < 144; i++) fast = approach(fast, 1, 1 / 144, 0.1);
    let slow = 0;
    for (let i = 0; i < 30; i++) slow = approach(slow, 1, 1 / 30, 0.1);
    expect(fast).toBeCloseTo(slow, 6);
    expect(approach(0, 1, 0.1, 0.1)).toBeCloseTo(1 - Math.exp(-1));
  });

  it('sweeps to full scale and back when the engine starts', () => {
    expect(ignitionSweep(0)).toBe(0);
    expect(ignitionSweep(IGNITION_SWEEP / 2)).toBeCloseTo(1);
    expect(ignitionSweep(IGNITION_SWEEP * 0.25)).toBeCloseTo(0.5);
    expect(ignitionSweep(IGNITION_SWEEP)).toBe(0);
    expect(ignitionSweep(5)).toBe(0);
  });
});
