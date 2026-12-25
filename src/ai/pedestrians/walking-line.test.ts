import { beforeAll, describe, expect, it } from 'vitest';
import { CITY } from '../../content/city';
import { generateCity, type CityModel } from '../../world/gen/city-layout';
import { PROP_PHYSICS } from '../../world/props/prop-library';
import { LaneNetwork } from '../traffic/lane-network';
import { emptyLinkPoint, SidewalkNav } from './sidewalk-nav';
import { WalkingLine } from './walking-line';

let model: CityModel;
let nav: SidewalkNav;
let line: WalkingLine;

beforeAll(() => {
  model = generateCity(CITY, 74613);
  const net = new LaneNetwork(model.layout);
  nav = new SidewalkNav(model.layout, (x, z) => model.terrain.districtAt(x, z), net.internalEdges);
  const widths = new Map(CITY.districts.map((d) => [d.id, d.sidewalkWidth]));
  line = new WalkingLine(model.layout.props, nav, {
    widthAt: (node) => widths.get(nav.district[node] ?? 'linden') ?? 3,
  });
});

/** Distance from (x, z) to the nearest thing that is solid at the height of a person (m). */
function gapToFurniture(x: number, z: number, y: number, near: readonly number[]): number {
  let gap = Infinity;
  for (const id of near) {
    const p = model.layout.props[id];
    if (Math.abs(p.y - y) > 1.8) continue;
    const c = Math.cos(p.rotY);
    const s = Math.sin(p.rotY);
    const dx = x - p.x;
    const dz = z - p.z;
    for (const { half, at } of PROP_PHYSICS[p.type].parts) {
      if (at[1] - half[1] > 1.8) continue;
      // Into the axes of the prop (rotation about y).
      const lx = Math.abs(dx * c - dz * s - at[0]) - half[0];
      const lz = Math.abs(dx * s + dz * c - at[2]) - half[2];
      gap = Math.min(gap, Math.hypot(Math.max(0, lx), Math.max(0, lz)));
    }
  }
  return gap;
}

describe('REG-W03: the walking line keeps clear of furniture', () => {
  it('every sidewalk of the city, wherever people walk on it: 0.5 m from everything solid', () => {
    const cells = new Map<string, number[]>();
    const cell = (x: number, z: number): string => `${Math.floor(x / 8)}:${Math.floor(z / 8)}`;
    model.layout.props.forEach((p, id) => {
      const key = cell(p.x, p.z);
      const list = cells.get(key);
      if (list) list.push(id);
      else cells.set(key, [id]);
    });
    const at = emptyLinkPoint();
    let points = 0;
    const tight: string[] = [];
    let worst = Infinity;
    for (let a = 0; a < nav.count; a++) {
      for (const b of nav.links[a]) {
        if (b < a || nav.crossing(a, b) >= 0) continue;
        const length = nav.linkLength(a, b);
        for (const want of [-0.9, 0, 0.9]) {
          for (let s = 0; s <= length; s += 0.25) {
            nav.linkPoint(a, b, s, at);
            const side = line.sideAt(a, b, s, want, 3);
            const x = at.x - at.dz * side;
            const z = at.z + at.dx * side;
            const near: number[] = [];
            for (const ox of [-8, 0, 8])
              for (const oz of [-8, 0, 8]) near.push(...(cells.get(cell(x + ox, z + oz)) ?? []));
            const gap = gapToFurniture(x, z, at.y, near);
            points++;
            if (gap >= 0.5) continue;
            worst = Math.min(worst, gap);
            tight.push(
              `${a}-${b} at ${s.toFixed(1)}/${length.toFixed(1)} want ${want} got ${side.toFixed(2)}: ${gap.toFixed(2)} m`,
            );
          }
        }
      }
    }
    expect(points).toBeGreaterThan(100_000);
    expect(
      tight.length,
      `${tight.length} of ${points}, worst ${worst.toFixed(2)}\n${tight.slice(0, 12).join('\n')}`,
    ).toBe(0);
  });
});
