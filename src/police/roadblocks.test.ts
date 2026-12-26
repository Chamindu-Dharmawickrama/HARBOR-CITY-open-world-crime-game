import { describe, expect, it } from 'vitest';
import { ALL_VEHICLES } from '../content/vehicles';
import { POLICE_UNITS } from '../content/police';
import { carsAcross, type BlockPlace } from './roadblocks';

const cruiser = ALL_VEHICLES.find((v) => v.id === POLICE_UNITS.cruiser.vehicle);
if (!cruiser) throw new Error('no cruiser');
const { length, width: wide } = cruiser;

/** Corners of a car on its place in the block. */
const corners = ({ lat, yaw }: BlockPlace): [number, number][] =>
  [
    [1, 1],
    [1, -1],
    [-1, -1],
    [-1, 1],
  ].map(([a, b]) => {
    const u = (a * length) / 2;
    const v = (b * wide) / 2;
    return [lat + u * Math.cos(yaw) - v * Math.sin(yaw), u * Math.sin(yaw) + v * Math.cos(yaw)];
  });

/** Gap between two cars along the axes of both (m; negative: one stands in the other). */
function gap(a: [number, number][], b: [number, number][]): number {
  let best = -Infinity;
  for (const box of [a, b])
    for (const k of [0, 1]) {
      const [px, py] = box[k];
      const [qx, qy] = box[k + 1];
      const l = Math.hypot(qx - px, qy - py);
      const along = (c: [number, number][]): number[] =>
        c.map(([x, y]) => (x * (qx - px) + y * (qy - py)) / l);
      const [p, q] = [along(a), along(b)];
      best = Math.max(best, Math.min(...p) - Math.max(...q), Math.min(...q) - Math.max(...p));
    }
  return best;
}

it('closes a street of two lanes with two cars and a wide one with four', () => {
  expect([4, 7, 8.8, 14, 18].map((road) => carsAcross(road, length, wide).length)).toEqual([1, 2, 2, 4, 4]);
});

describe('REG-K12: the cars of a roadblock stand beside each other, not in each other', () => {
  for (const road of [3.5, 6, 7, 8.8, 10.5, 14, 18])
    it(`on a road of ${road} m`, () => {
      const cars = carsAcross(road, length, wide).map(corners);
      for (let i = 0; i < cars.length; i++)
        for (let k = 0; k < i; k++) expect(gap(cars[i], cars[k]), `cars ${k} and ${i}`).toBeGreaterThan(0.1);
      // And nobody drives between them: no gap across the road as wide as a car.
      const spans = cars.map((c) => c.map(([x]) => x)).map((x) => [Math.min(...x), Math.max(...x)] as const);
      let covered = -road / 2;
      for (const [from, to] of [...spans].sort((a, b) => a[0] - b[0])) {
        expect(from - covered).toBeLessThan(1.5);
        covered = Math.max(covered, to);
      }
      expect(road / 2 - covered).toBeLessThan(1.5);
    });
});
