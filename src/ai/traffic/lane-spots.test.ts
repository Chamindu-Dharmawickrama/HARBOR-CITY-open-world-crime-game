import { beforeAll, describe, expect, it } from 'vitest';
import { CITY } from '../../content/city';
import { generateCity } from '../../world/gen/city-layout';
import { createLanePoint, LaneNetwork } from './lane-network';
import { LaneSpots } from './lane-spots';

let net: LaneNetwork;
let spots: LaneSpots;
beforeAll(() => {
  net = new LaneNetwork(generateCity(CITY, 74613).layout);
  spots = new LaneSpots(net);
});

interface Seen {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

function visit(
  x: number,
  y: number,
  z: number,
  radius: number,
  take = Infinity,
): { all: Seen[]; found: boolean } {
  const all: Seen[] = [];
  const found = spots.nearest(x, y, z, radius, (sx, sy, sz, yaw) => {
    all.push({ x: sx, y: sy, z: sz, yaw });
    return all.length >= take;
  });
  return { all, found };
}

/** A point beside the middle of a lane, `off` metres to its right. */
function beside(lane: number, off: number): { x: number; y: number; z: number } {
  const p = net.sample(lane, net.length[lane] / 2, createLanePoint());
  return { x: p.x - p.dz * off, y: p.y, z: p.z + p.dx * off };
}

const long = (): number => {
  for (let i = 0; i < net.count; i++) if (!net.connector[i] && net.length[i] > 60) return i;
  throw new Error('no long lane');
};

describe('road spots for stranded vehicles', () => {
  it('visits spots on the lanes from the nearest outwards and stops at the first that is taken', () => {
    const at = beside(long(), 9);
    const { all, found } = visit(at.x, at.y, at.z, 90);
    expect(found).toBe(false);
    expect(all.length).toBeGreaterThan(10);
    const d = all.map((s) => Math.hypot(s.x - at.x, s.z - at.z, (s.y - at.y) * 3));
    for (let i = 1; i < d.length; i++) expect(d[i]).toBeGreaterThanOrEqual(d[i - 1] - 1e-6);
    expect(d[0]).toBeLessThan(14);
    const one = visit(at.x, at.y, at.z, 90, 3);
    expect(one.found).toBe(true);
    expect(one.all).toEqual(all.slice(0, 3));
  });

  it('faces the way the lane runs, and never lies in a junction', () => {
    const at = beside(long(), 5);
    const point = createLanePoint();
    const lanes: number[] = [];
    for (const s of visit(at.x, at.y, at.z, 90).all) {
      let lane = -1;
      let along = 0;
      for (const id of net.lanesNear(s.x, s.z, 2, lanes)) {
        if (net.connector[id]) continue;
        for (let k = 0; k <= net.length[id]; k += 1) {
          const p = net.sample(id, k, point);
          const facing = p.dx * Math.sin(s.yaw) + p.dz * Math.cos(s.yaw);
          if (Math.hypot(p.x - s.x, p.z - s.z) < 0.8 && facing > 0.9) {
            lane = id;
            along = k;
          }
        }
      }
      expect(lane, `on a lane at ${s.x.toFixed(1)} ${s.z.toFixed(1)}`).toBeGreaterThanOrEqual(0);
      expect(along).toBeGreaterThan(6);
      expect(along).toBeLessThan(net.length[lane] - 6);
    }
  });

  it('finds nothing far out at sea', () => {
    expect(visit(9000, 0, 9000, 90).all).toHaveLength(0);
  });
});
