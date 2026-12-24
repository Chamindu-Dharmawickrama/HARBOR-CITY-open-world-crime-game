import { describe, expect, it } from 'vitest';
import { cornersTaken, walkAround } from './walk-around';

const W = 0.9;
const L = 2.2;

/** Walks from a point to a door; returns the length of the way and how deep it went into the car. */
function walk(
  px: number,
  pz: number,
  tx: number,
  tz: number,
  closed = 0,
): { length: number; inside: boolean } {
  const next = { x: 0, z: 0 };
  let x = px;
  let z = pz;
  let length = 0;
  let inside = false;
  for (let i = 0; i < 4000; i++) {
    walkAround(x, z, tx, tz, W, L, next, 0, closed);
    const d = Math.hypot(next.x - x, next.z - z);
    if (d < 0.02 && next.x === tx && next.z === tz) return { length, inside };
    const step = Math.min(d, 0.05);
    x += ((next.x - x) / Math.max(d, 1e-6)) * step;
    z += ((next.z - z) / Math.max(d, 1e-6)) * step;
    length += step;
    if (Math.abs(x) < W && Math.abs(z) < L) inside = true;
  }
  return { length: Infinity, inside };
}

describe('walking around a car', () => {
  it('goes straight when nothing is in the way', () => {
    const out = { x: 0, z: 0 };
    walkAround(4, 1, 1.4, 0.3, W, L, out);
    expect(out).toEqual({ x: 1.4, z: 0.3 });
  });

  it('reaches either front door from any side without walking through the car', () => {
    for (const door of [1.4, -1.4]) {
      for (let k = 0; k < 24; k++) {
        const a = (k / 24) * Math.PI * 2;
        const r = walk(Math.sin(a) * 4, Math.cos(a) * 4, door, 0.3);
        expect(r.inside, `from ${k}`).toBe(false);
        expect(r.length, `from ${k}`).toBeLessThan(12);
      }
    }
  });

  it('gets past it whichever way it stands', () => {
    for (let from = 0; from < 24; from++)
      for (let to = 0; to < 24; to++) {
        const [a, b] = [(from / 24) * Math.PI * 2, (to / 24) * Math.PI * 2];
        const r = walk(Math.sin(a) * 4, Math.cos(a) * 4, Math.sin(b) * 4, Math.cos(b) * 4);
        expect(r.inside, `${from} to ${to}`).toBe(false);
        expect(r.length, `${from} to ${to}`).toBeLessThan(11);
      }
  });

  it('leaves out corners inside a wall', () => {
    // A car broadside on the way, its nose against a wall.
    const closed = cornersTaken(W, L, 0, (_x, z) => z > L);
    const free = walk(4, 1, -4, 1);
    const round = walk(4, 1, -4, 1, closed);
    expect(round.inside).toBe(false);
    expect(round.length).toBeGreaterThan(free.length + 1);
    expect(walk(4, 1, -4, 1, 0b1111).inside).toBe(true);
  });

  it('takes the shorter way round', () => {
    const out = { x: 0, z: 0 };
    walkAround(1.4, 1.8, -1.4, 0.3, W, L, out);
    expect(out.z).toBeGreaterThan(0);
    walkAround(1.4, -1.8, -1.4, -0.3, W, L, out);
    expect(out.z).toBeLessThan(0);
  });
});
