import { describe, expect, it } from 'vitest';
import { pointInPolygon, signedArea } from './geometry2d';
import { junctionOutline, JunctionSurface, type RoadEnd } from './junction-surface';

const NODE = { x: 10, y: 5, z: -20 };

/** A road that leaves the node toward `angle` (radians from +x toward +z) and ends `away` metres out. */
function road(angle: number, slope: number, away = 12, half = 5): RoadEnd {
  const dirX = Math.cos(angle);
  const dirZ = Math.sin(angle);
  return {
    x: NODE.x + dirX * away,
    y: NODE.y + slope * away,
    z: NODE.z + dirZ * away,
    dirX,
    dirZ,
    half,
    slope,
  };
}

const QUARTER = Math.PI / 2;

describe('junction surface', () => {
  it('meets every road at the height where it ends, over its whole width', () => {
    // A crossing on a hillside with a side road that climbs away steeply.
    const ends = [road(0, 0.08), road(QUARTER, -0.05), road(2 * QUARTER, -0.06), road(3 * QUARTER, 0.12)];
    const surface = new JunctionSurface(NODE, ends);
    expect(surface.plane).toBe(false);
    for (const e of ends)
      for (const side of [-1, -0.5, 0, 0.5, 1]) {
        const x = e.x - e.dirZ * e.half * side;
        const z = e.z + e.dirX * e.half * side;
        expect(Math.abs(surface.heightAt(x, z) - e.y)).toBeLessThan(0.01);
      }
  });

  it('has no step anywhere: someone who crosses it climbs steadily', () => {
    const surface = new JunctionSurface(NODE, [road(0, 0.1), road(2, -0.1), road(4, 0.02)]);
    for (let angle = 0; angle < Math.PI * 2; angle += 0.2) {
      let last = surface.heightAt(NODE.x, NODE.z);
      for (let d = 0.25; d <= 12; d += 0.25) {
        const y = surface.heightAt(NODE.x + Math.cos(angle) * d, NODE.z + Math.sin(angle) * d);
        expect(Math.abs(y - last)).toBeLessThan(0.25);
        last = y;
      }
    }
  });

  it('is level where the roads are, and a plane needs no finer mesh', () => {
    const surface = new JunctionSurface(NODE, [road(0, 0), road(QUARTER, 0), road(3, 0)]);
    expect(surface.plane).toBe(true);
    expect(surface.heightAt(NODE.x + 3, NODE.z - 7)).toBeCloseTo(NODE.y, 6);
  });
});

describe('junction outline', () => {
  const inside = (outline: ReturnType<typeof junctionOutline>, x: number, z: number): boolean =>
    pointInPolygon({ x: NODE.x + x, z: NODE.z + z }, outline);

  it('goes from the end of one road to the next, counter-clockwise', () => {
    const outline = junctionOutline(NODE, [
      road(3 * QUARTER, 0),
      road(0, 0),
      road(QUARTER, 0),
      road(Math.PI, 0),
    ]);
    expect(outline).toHaveLength(8);
    expect(signedArea(outline)).toBeGreaterThan(0);
    expect(inside(outline, 11.9, 4.9)).toBe(true);
    expect(inside(outline, 11.9, 6)).toBe(false);
  });

  it('includes the outside of a bend where all roads leave to one side', () => {
    const outline = junctionOutline(NODE, [road(-0.9, 0), road(0, 0), road(0.9, 0)]);
    // Behind the node, where a car that goes from the first road to the last swings out.
    expect(inside(outline, -1, 0)).toBe(true);
    expect(inside(outline, -8, 0)).toBe(false);
  });

  it('keeps the full width of a tunnel mouth up to the node', () => {
    const outline = junctionOutline(NODE, [
      road(0, 0, 12, 4),
      road(QUARTER, 0, 12, 4),
      road(Math.PI - 0.1, 0, 12, 7),
    ]);
    expect(inside(outline, -3, -6.2)).toBe(true);
  });
});
