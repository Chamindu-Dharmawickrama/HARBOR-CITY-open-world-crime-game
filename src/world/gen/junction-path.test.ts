import { describe, expect, it } from 'vitest';
import { CITY } from '../../content/city';
import { generateCity } from './city-layout';
import { distance, dot, normalize, sub, type Vec2 } from './geometry2d';
import { junctionPath, type LaneEnd } from './junction-path';

const end = (x: number, z: number, dir: Vec2): LaneEnd => ({ p: { x, y: 0, z }, dir, stub: false });
const north = { x: 0, z: -1 };
const east = { x: 1, z: 0 };
const square = [
  { x: -10, z: 10 },
  { x: -10, z: -10 },
  { x: 10, z: -10 },
  { x: 10, z: 10 },
];

const headings = (path: readonly Vec2[]): Vec2[] => path.slice(1).map((p, i) => normalize(sub(p, path[i])));

describe('the way through a junction', () => {
  it('starts and ends along its lanes, and turns evenly where there is room', () => {
    const path = junctionPath(end(2, 9, north), end(9, 2, east), square, 8);
    const way = headings(path);
    expect(dot(way[0], north)).toBeGreaterThan(0.95);
    expect(dot(way.at(-1)!, east)).toBeGreaterThan(0.95);
    for (let i = 1; i < way.length; i++) expect(dot(way[i - 1], way[i])).toBeGreaterThan(0.9);
  });

  it('goes straight on where the lanes lie in one line', () => {
    for (const p of junctionPath(end(2, 9, north), end(2, -9, north), square, 4))
      expect(p.x).toBeCloseTo(2, 5);
  });
});

/** Where two lanes nearly lie in one line, their lines cross anywhere: also behind the car. */
describe('REG-K14: paths through the junctions of the city', () => {
  it.each([74613, 1, 7])('never fold back: seed %i', (seed) => {
    const { lanes, laneNodes } = generateCity(CITY, seed).layout;
    const points = (id: number): Vec2[] => lanes[id].points.map((n) => laneNodes[n]);
    const length = (id: number): number =>
      points(id).reduce((sum, p, i, all) => (i > 0 ? sum + distance(all[i - 1], p) : 0), 0);
    const comesFrom = new Map<number, number>();
    for (const l of lanes) if (!l.isConnector) for (const c of l.next) comesFrom.set(c, l.id);
    const folded: number[] = [];
    let paths = 0;
    for (const { id, isConnector, next } of lanes) {
      const from = comesFrom.get(id);
      // Between junctions that reach into each other only a stub of the road is left, met at any angle.
      if (!isConnector || from === undefined || length(from) < 1 || length(next[0]) < 1) continue;
      paths++;
      const way = headings([points(from).at(-2)!, ...points(id), points(next[0])[1]]);
      if (way.some((d, i) => i > 0 && dot(way[i - 1], d) < 0)) folded.push(id);
    }
    expect(paths).toBeGreaterThan(2500);
    // Dead ends turn round in 8 m: their paths may.
    expect(folded.filter((id) => lanes[id].speedLimit > 5)).toEqual([]);
  });
});
