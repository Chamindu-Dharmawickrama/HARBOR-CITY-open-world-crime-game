import { beforeAll, describe, expect, it } from 'vitest';
import { CITY } from '../../content/city';
import { generateCity, type CityModel } from '../../world/gen/city-layout';
import { insetPolygon, pointSegmentDistance, resamplePolyline, type Vec2 } from '../../world/gen/geometry2d';
import { LaneNetwork } from '../traffic/lane-network';
import { emptyLinkPoint, POI_KINDS, SidewalkNav } from './sidewalk-nav';

let model: CityModel;
let nav: SidewalkNav;

beforeAll(() => {
  model = generateCity(CITY, 74613);
  const net = new LaneNetwork(model.layout);
  nav = new SidewalkNav(model.layout, (x, z) => model.terrain.districtAt(x, z), net.internalEdges);
});

describe('sidewalk navigation', () => {
  it('routes along sidewalk links and across crosswalks', () => {
    const a = nav.nearest(560, 430, 80);
    const b = nav.nearest(760, 230, 120);
    expect(a).toBeGreaterThanOrEqual(0);
    expect(b).toBeGreaterThanOrEqual(0);
    const path: number[] = [];
    expect(nav.findPath(a, b, path)).toBe(true);
    expect(path[0]).toBe(a);
    expect(path[path.length - 1]).toBe(b);
    let crossings = 0;
    for (let i = 1; i < path.length; i++) {
      expect(nav.links[path[i - 1]]).toContain(path[i]);
      expect(nav.distance(path[i - 1], path[i])).toBeLessThan(40);
      if (nav.crossing(path[i - 1], path[i]) >= 0) crossings++;
    }
    expect(crossings).toBeGreaterThan(0);
  });

  it('finds places of every kind to walk to', () => {
    for (const kind of POI_KINDS) expect(nav.poisByKind.get(kind)?.length ?? 0).toBeGreaterThan(5);
    const docks = (nav.poisByKind.get('dock') ?? []).map((i) => nav.pois[i].node);
    expect(docks.filter((n) => nav.district[n] === 'gantry').length / docks.length).toBeGreaterThan(0.8);
  });

  it('has signalled and unsignalled crosswalks and no crossings over internal junction links', () => {
    expect(nav.crosswalks.some((c) => c.signalized)).toBe(true);
    expect(nav.crosswalks.some((c) => !c.signalized)).toBe(true);
    const net = new LaneNetwork(model.layout);
    for (const c of nav.crosswalks) {
      if (net.internalEdges.has(c.edge)) expect(nav.links[c.a]).not.toContain(c.b);
    }
  });

  it('walks ring links around block corners instead of cutting across them', () => {
    // The sidewalk centre line of every block, as the generator resamples it into ring nodes.
    const ringOf: Vec2[][] = [];
    let id = 0;
    for (const block of model.layout.blocks) {
      const width = model.terrain.district(block.district).sidewalkWidth;
      const path = insetPolygon(block.curb, width / 2) ?? block.curb;
      const count = resamplePolyline([...path, path[0]], 12).slice(0, -1).length;
      if (count < 3) continue;
      for (let i = 0; i < count; i++) ringOf[id + i] = path;
      id += count;
    }
    expect(id).toBe(nav.count);
    const offLine = (x: number, z: number, ring: readonly Vec2[]): number => {
      let best = Infinity;
      for (let i = 0; i < ring.length; i++)
        best = Math.min(best, pointSegmentDistance({ x, z }, ring[i], ring[(i + 1) % ring.length]).distance);
      return best;
    };
    const point = emptyLinkPoint();
    let links = 0;
    let chordWorst = 0;
    let walkedWorst = 0;
    for (let a = 0; a < nav.count; a++) {
      for (const b of nav.links[a]) {
        if (b < a || nav.crossing(a, b) >= 0 || ringOf[a] !== ringOf[b]) continue;
        links++;
        const len = nav.linkLength(a, b);
        expect(len).toBeGreaterThanOrEqual(nav.distance(a, b) - 1e-3);
        for (let k = 0; k <= 8; k++) {
          nav.linkPoint(a, b, (len * k) / 8, point);
          walkedWorst = Math.max(walkedWorst, offLine(point.x, point.z, ringOf[a]));
          const t = k / 8;
          const cx = nav.x[a] + (nav.x[b] - nav.x[a]) * t;
          const cz = nav.z[a] + (nav.z[b] - nav.z[a]) * t;
          chordWorst = Math.max(chordWorst, offLine(cx, cz, ringOf[a]));
        }
      }
    }
    expect(links).toBeGreaterThan(1000);
    expect(nav.bentLinks).toBeGreaterThan(200);
    // Chords cut corners by metres; the walked line stays on the sidewalk's centre line.
    expect(chordWorst).toBeGreaterThan(2);
    expect(walkedWorst).toBeLessThan(0.06);
  });

  it('link points run continuously from node to node in both directions', () => {
    const point = emptyLinkPoint();
    const back = emptyLinkPoint();
    const corner = { x: 0, z: 0 };
    let checked = 0;
    for (let a = 0; a < nav.count && checked < 200; a++) {
      for (const b of nav.links[a]) {
        if (!nav.cornerOf(a, b, corner)) continue;
        checked++;
        const len = nav.linkLength(a, b);
        nav.linkPoint(a, b, 0, point);
        expect(Math.hypot(point.x - nav.x[a], point.z - nav.z[a])).toBeLessThan(1e-3);
        nav.linkPoint(a, b, len, point);
        expect(Math.hypot(point.x - nav.x[b], point.z - nav.z[b])).toBeLessThan(1e-3);
        let px = nav.x[a];
        let pz = nav.z[a];
        for (let k = 1; k <= 40; k++) {
          const s = (len * k) / 40;
          nav.linkPoint(a, b, s, point);
          // Steps of len / 40 along the line, never a jump; the same point walking the other way.
          expect(Math.hypot(point.x - px, point.z - pz)).toBeLessThan(len / 40 + 1e-3);
          nav.linkPoint(b, a, len - s, back);
          expect(Math.hypot(point.x - back.x, point.z - back.z)).toBeLessThan(1e-3);
          px = point.x;
          pz = point.z;
        }
      }
    }
    expect(checked).toBeGreaterThan(50);
  });

  it('knows which places can be reached on foot: every island for itself', () => {
    const path: number[] = [];
    const islands = new Set<number>();
    for (let a = 0; a < nav.count; a += 97) {
      const b = (a * 31 + 1201) % nav.count;
      expect(nav.connected(a, b)).toBe(nav.findPath(a, b, path, Infinity));
      islands.add([...islands].find((i) => nav.connected(i, a)) ?? a);
    }
    expect(islands.size).toBeGreaterThan(1);
  });

  it('gives up on impossible routes within the expansion budget', () => {
    const island = nav.nearest(-900, 700, 400);
    const far = nav.nearest(900, -600, 400);
    const path: number[] = [];
    const found = nav.findPath(island, far, path, 50);
    expect(found).toBe(false);
    expect(path).toHaveLength(0);
  });
});
