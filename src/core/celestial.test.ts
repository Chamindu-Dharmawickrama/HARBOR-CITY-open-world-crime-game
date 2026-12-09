import { describe, expect, it } from 'vitest';
import { createSkyBody, daylight, moonIllumination, moonPhase, moonPosition, sunPosition } from './celestial';

const DEG = Math.PI / 180;
const sun = (h: number) => sunPosition(h, createSkyBody());

/** First hour (to 1 minute) in [from, to) where the sun crosses the horizon in direction `rising`. */
function crossing(from: number, to: number, rising: boolean): number {
  let prev = sun(from).elevation;
  for (let h = from + 1 / 60; h < to; h += 1 / 60) {
    const e = sun(h).elevation;
    if (rising ? prev < 0 && e >= 0 : prev >= 0 && e < 0) return h;
    prev = e;
  }
  return NaN;
}

describe('sun', () => {
  it('rises a little before 6:00 in the east-north-east and sets around 19:35', () => {
    const rise = crossing(3, 9, true);
    const set = crossing(16, 22, false);
    expect(rise).toBeGreaterThan(5.5);
    expect(rise).toBeLessThan(6.2);
    expect(set).toBeGreaterThan(19.2);
    expect(set).toBeLessThan(20);
    const morning = sun(rise);
    expect(morning.x).toBeGreaterThan(0.8); // east (+X)
    expect(morning.z).toBeLessThan(0); // a little north (−Z)
    const evening = sun(set);
    expect(evening.x).toBeLessThan(-0.8); // west
  });

  it('stands in the south at noon, about 65° high, and lowest at midnight', () => {
    const noon = sun(12.75);
    expect(noon.elevation / DEG).toBeCloseTo(65, 0);
    expect(noon.z).toBeGreaterThan(0); // south is +Z
    expect(Math.abs(noon.x)).toBeLessThan(1e-6);
    expect(sun(0.75).elevation / DEG).toBeCloseTo(-35, 0);
  });

  it('returns unit vectors', () => {
    for (let h = 0; h < 24; h += 0.7) {
      const s = sun(h);
      expect(Math.hypot(s.x, s.y, s.z)).toBeCloseTo(1, 9);
      expect(s.y).toBeCloseTo(Math.sin(s.elevation), 9);
    }
  });
});

describe('daylight', () => {
  it('ramps from night to day through twilight', () => {
    expect(daylight(-20 * DEG)).toBe(0);
    expect(daylight(-6 * DEG)).toBe(0);
    expect(daylight(1 * DEG)).toBeCloseTo(0.5, 5);
    expect(daylight(8 * DEG)).toBe(1);
    expect(daylight(60 * DEG)).toBe(1);
    let prev = -1;
    for (let e = -10; e <= 12; e += 0.5) {
      const d = daylight(e * DEG);
      expect(d).toBeGreaterThanOrEqual(prev);
      prev = d;
    }
  });
});

describe('moon', () => {
  it('cycles through its phases over 29.5 days', () => {
    expect(moonPhase(0, 0)).toBeCloseTo(0.4, 6);
    const p1 = moonPhase(29, 12);
    expect(p1).toBeCloseTo(0.4, 1);
    expect(moonIllumination(0)).toBeCloseTo(0, 9);
    expect(moonIllumination(0.5)).toBeCloseTo(1, 9);
  });

  it('is up in the first nights of the game', () => {
    // Day 0 at 23:00, the moon (a few days before full) is above the horizon.
    const m = moonPosition(0, 23, createSkyBody());
    expect(m.elevation).toBeGreaterThan(10 * DEG);
  });

  it('a full moon is opposite the sun', () => {
    // Find the day when the phase is 0.5 and check midnight.
    let day = 0;
    while (Math.abs(moonPhase(day, 0.75) - 0.5) > 0.02 && day < 40) day++;
    const m = moonPosition(day, 0.75, createSkyBody());
    const s = sun(0.75);
    expect(m.x * s.x + m.y * s.y + m.z * s.z).toBeLessThan(-0.9);
  });
});
