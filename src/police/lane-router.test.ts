import { beforeAll, describe, expect, it } from 'vitest';
import { LaneNetwork } from '../ai/traffic/lane-network';
import { CITY } from '../content/city';
import { SERVICES } from '../content/police';
import { Rng } from '../core/rng';
import { generateCity } from '../world/gen/city-layout';
import type { CityLayout } from '../world/gen/types';
import { emptyLocation, LaneRouter, RouteFollower } from './lane-router';
import { emptyPlan, planRoadblock, predictAhead } from './roadblocks';
import { nearestService, placeServices } from './services';

let net: LaneNetwork;
let router: LaneRouter;
let layout: CityLayout;

beforeAll(() => {
  layout = generateCity(CITY, 74613).layout;
  net = new LaneNetwork(layout);
  router = new LaneRouter(net);
});

describe('lane router', () => {
  it('plans a trip the way a person drives: either side of the road, and turning round', () => {
    const route: number[] = [];
    const start = emptyLocation();
    const end = emptyLocation();
    const p = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
    const metres = (): number =>
      route.reduce((sum, l) => sum + net.length[l], 0) - start.s - (net.length[end.lane] - end.s);
    const rng = new Rng(11);
    let shorter = 0;
    for (let i = 0; i < 60; i++) {
      const a = net.spawnLanes[rng.int(0, net.spawnLanes.length)];
      const b = net.spawnLanes[rng.int(0, net.spawnLanes.length)];
      net.sample(a, net.length[a] * 0.5, p);
      const { x, z, dx, dz } = p;
      net.sample(b, net.length[b] * 0.5, p);
      if (!router.plan(x, z, dx, dz, p.x, p.z, 80, route, start, end, 20_000)) continue;
      expect(route[0]).toBe(start.lane);
      expect(route[route.length - 1]).toBe(end.lane);
      for (let k = 1; k < route.length; k++) expect(net.next[route[k - 1]]).toContain(route[k]);
      net.sample(end.lane, end.s, p);
      const planned = metres();
      expect(planned).toBeGreaterThanOrEqual(0);
      if (router.route(a, b, route, 20_000)) {
        const strict = route.reduce((sum, l) => sum + net.length[l], 0);
        if (planned < strict - 200) shorter++;
      }
    }
    expect(shorter).toBeGreaterThan(3);
    // Along the south shore from the ferry quay: straight there, not round the island.
    expect(router.plan(594, 829, -1, 0, 285, 824, 80, route, start, end, 20_000)).toBe(true);
    expect(metres()).toBeLessThan(360);
    // Facing the wrong way costs a turn, not a trip round the city.
    expect(router.plan(594, 829, 1, 0, 285, 824, 80, route, start, end, 20_000)).toBe(true);
    expect(metres()).toBeLessThan(360);
  });

  it('finds connected routes between lanes across the city', () => {
    const rng = new Rng(5);
    const route: number[] = [];
    let found = 0;
    for (let i = 0; i < 30; i++) {
      const a = net.spawnLanes[rng.int(0, net.spawnLanes.length)];
      const b = net.spawnLanes[rng.int(0, net.spawnLanes.length)];
      if (!router.route(a, b, route, 20_000)) continue;
      found++;
      expect(route[0]).toBe(a);
      expect(route[route.length - 1]).toBe(b);
      for (let k = 1; k < route.length; k++) expect(net.next[route[k - 1]]).toContain(route[k]);
    }
    // The road graph is connected across the islands (a few one-way corners may not be).
    expect(found).toBeGreaterThanOrEqual(27);
  });

  it('locates a point on the right side of the road and follows a route with look-ahead', () => {
    const lane = net.spawnLanes[10];
    const p = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
    net.sample(lane, net.length[lane] / 2, p);
    const loc = emptyLocation();
    expect(router.locate(p.x, p.z, 5, loc, p.dx, p.dz)).toBe(true);
    // A lane running the same way through the same spot (itself, or a neighbour lane).
    const q = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
    net.sample(loc.lane, loc.s, q);
    expect(q.dx * p.dx + q.dz * p.dz).toBeGreaterThan(0.3);
    const target = net.spawnLanes[200];
    const route: number[] = [];
    expect(router.route(loc.lane, target, route, 20_000)).toBe(true);
    const f = new RouteFollower(net);
    f.set(route, loc.s);
    const before = f.remaining;
    net.sample(loc.lane, Math.min(net.length[loc.lane], loc.s + 3), q);
    f.track(q.x, q.z);
    expect(f.remaining).toBeLessThan(before);
    const ahead = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
    f.lookahead(12, ahead);
    expect(Math.hypot(ahead.x - q.x, ahead.z - q.z)).toBeGreaterThan(4);
    expect(f.cornerSpeed(45, 7.5, 6.5, 40)).toBeGreaterThan(3);
  });
});

describe('roadblock planning', () => {
  it('predicts a point on the road ahead and measures the road there', () => {
    const plan = emptyPlan();
    let planned = 0;
    for (let i = 0; i < 40; i++) {
      const lane = net.spawnLanes[i * 7];
      const out = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
      const end = predictAhead(net, lane, 0, 120, out);
      if (end < 0) continue;
      if (!planRoadblock(net, lane, 0, 120, plan)) continue;
      planned++;
      expect(plan.left + plan.right).toBeGreaterThan(2.5);
      expect(plan.left + plan.right).toBeLessThan(40);
      expect(plan.approachLeft + plan.approachRight).toBeGreaterThan(2);
      expect(Math.hypot(plan.dx, plan.dz)).toBeCloseTo(1, 3);
      expect(net.connector[plan.lane]).toBe(0);
    }
    expect(planned).toBeGreaterThan(15);
  });
});

describe('services', () => {
  it('places every station, hospital and Fresh Coat on the generated city', () => {
    const spots = placeServices(SERVICES, layout, router);
    expect(spots.length).toBe(SERVICES.length);
    for (const s of spots) {
      expect(Number.isFinite(s.x + s.y + s.z)).toBe(true);
      expect(Math.hypot(s.x - s.def.near.x, s.z - s.def.near.z)).toBeLessThan(170);
    }
    const h = nearestService(spots, 'hospital', 560, 380);
    expect(h?.def.district).toBe('meridian');
  });
});
