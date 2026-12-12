import { describe, expect, it } from 'vitest';
import {
  airAbsorptionCutoff,
  ATTENUATION,
  distanceGain,
  needsOcclusionTest,
  occlusionTarget,
  propagationDelay,
} from './attenuation';
import { DOPPLER_LIMITS, dopplerFromMotion, dopplerRatio, ratioToCents, SPEED_OF_SOUND } from './doppler';

describe('Doppler', () => {
  it('raises the pitch while a source approaches and lowers it after it passes', () => {
    expect(dopplerRatio(0, 0)).toBe(1);
    expect(dopplerRatio(34.3, 0)).toBeCloseTo(SPEED_OF_SOUND / (SPEED_OF_SOUND - 34.3), 6);
    expect(dopplerRatio(34.3, 0)).toBeGreaterThan(1.1);
    expect(dopplerRatio(-34.3, 0)).toBeCloseTo(SPEED_OF_SOUND / (SPEED_OF_SOUND + 34.3), 6);
    expect(dopplerRatio(-34.3, 0)).toBeLessThan(0.92);
    // A listener moving toward a still source hears it higher too.
    expect(dopplerRatio(0, 20)).toBeCloseTo((SPEED_OF_SOUND + 20) / SPEED_OF_SOUND, 6);
  });

  it('follows a pass-by: above 1 before the closest point, below 1 after', () => {
    // A car at 30 m/s along +x, passing 6 m from a listener at the origin.
    const ratios: number[] = [];
    for (let x = -80; x <= 80; x += 10) ratios.push(dopplerFromMotion(x, 0, 6, 30, 0, 0, 0, 0, 0, 0, 0, 0));
    const before = ratios.slice(0, 8);
    const after = ratios.slice(9);
    for (const r of before) expect(r).toBeGreaterThan(1);
    for (const r of after) expect(r).toBeLessThan(1);
    expect(ratios[8]).toBeCloseTo(1, 6);
    // The shift grows with the radial speed: far away (almost head-on) it is largest.
    expect(before[0]).toBeGreaterThan(before[7]);
  });

  it('stays finite and clamped near the speed of sound', () => {
    expect(dopplerRatio(SPEED_OF_SOUND, 0)).toBe(DOPPLER_LIMITS.max);
    expect(dopplerRatio(-10 * SPEED_OF_SOUND, 0)).toBe(DOPPLER_LIMITS.min);
    expect(dopplerFromMotion(0, 0, 0, 10, 0, 0, 0, 0, 0, 0, 0, 0)).toBe(1);
    expect(ratioToCents(2)).toBeCloseTo(1200, 9);
  });
});

describe('attenuation', () => {
  it('falls off with distance and reaches zero at the maximum', () => {
    expect(distanceGain(0, 100)).toBe(1);
    expect(distanceGain(ATTENUATION.refDistance, 100)).toBe(1);
    expect(distanceGain(20, 100)).toBeLessThan(distanceGain(10, 100));
    expect(distanceGain(100, 100)).toBe(0);
    expect(distanceGain(99, 100)).toBeGreaterThanOrEqual(0);
  });

  it('dulls far sounds (air absorption) and delays them by the speed of sound', () => {
    expect(airAbsorptionCutoff(0)).toBeCloseTo(ATTENUATION.nearCutoff);
    expect(airAbsorptionCutoff(300)).toBeLessThan(airAbsorptionCutoff(50));
    expect(airAbsorptionCutoff(5000)).toBeCloseTo(ATTENUATION.farCutoff);
    expect(propagationDelay(343)).toBeCloseTo(1, 9);
  });

  it('low-passes and lowers occluded sources, never near ones', () => {
    const out = { cutoff: 0, gain: 0 };
    occlusionTarget(0, out);
    expect(out).toEqual({ cutoff: ATTENUATION.nearCutoff, gain: 1 });
    occlusionTarget(1, out);
    expect(out.cutoff).toBeCloseTo(ATTENUATION.occludedCutoff);
    expect(out.gain).toBeCloseTo(ATTENUATION.occludedGain);
    const half = occlusionTarget(0.5, { cutoff: 0, gain: 0 });
    expect(half.cutoff).toBeLessThan(ATTENUATION.nearCutoff);
    expect(half.cutoff).toBeGreaterThan(ATTENUATION.occludedCutoff);
    expect(needsOcclusionTest(3, 200)).toBe(false);
    expect(needsOcclusionTest(50, 200)).toBe(true);
    expect(needsOcclusionTest(250, 200)).toBe(false);
  });
});
