import { describe, expect, it } from 'vitest';
import { HELI, HeliFlight, type Skyline } from './helicopter';

const DT = 1 / 60;

/** Flat ground with a 60 m tower block around (100, 100). */
const sky: Skyline = {
  groundAt: () => 0,
  ceilingAt: (x, z) => (Math.abs(x - 100) < 40 && Math.abs(z - 100) < 40 ? 60 : 0),
};

describe('police helicopter', () => {
  it('flies to the point of interest and orbits it above the rooftops', () => {
    const f = new HeliFlight(-200, 70, 0, 0);
    let minAltitude = Infinity;
    for (let t = 0; t < 40; t += DT) {
      f.step(DT, sky, 100, 100, false, 0, 0, 0, 80);
      if (t > 25) minAltitude = Math.min(minAltitude, f.pos.y);
    }
    const d = Math.hypot(f.pos.x - 100, f.pos.z - 100);
    expect(d).toBeGreaterThan(HELI.orbitRadius * 0.6);
    expect(d).toBeLessThan(HELI.orbitRadius * 1.6);
    expect(minAltitude).toBeGreaterThan(60 + HELI.roofClearance * 0.8);
    expect(Math.hypot(f.vel.x, f.vel.z)).toBeLessThanOrEqual(HELI.maxSpeed + 0.01);
  });

  it('the searchlight locks onto a moving target while it is seen', () => {
    const f = new HeliFlight(0, 45, -40, 0);
    let worst = 0;
    for (let t = 0; t < 12; t += DT) {
      // A car driving east at 15 m/s.
      const x = t * 15;
      f.step(DT, sky, x, 0, true, x, 1, 0, 60);
      if (t > 4) worst = Math.max(worst, f.beamError(x, 1, 0));
    }
    expect(f.tracking).toBe(true);
    expect(worst).toBeLessThan(HELI.beamAngle);
  });

  it('without a sighting the beam sweeps the search area instead', () => {
    const f = new HeliFlight(0, 45, 0, 0);
    const xs: number[] = [];
    for (let t = 0; t < 20; t += DT) {
      f.step(DT, sky, 0, 0, false, 500, 0, 500, 60);
      xs.push(f.beam.x);
    }
    expect(f.tracking).toBe(false);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(20);
    expect(Math.max(...xs.map(Math.abs))).toBeLessThan(60);
  });
});
