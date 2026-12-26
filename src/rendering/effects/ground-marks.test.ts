import { describe, expect, it } from 'vitest';
import { GroundMarks, Trail, type Footprint } from './ground-marks';

const at = (x: number, z: number, more: Partial<Footprint> = {}): Footprint => ({
  x,
  y: 0,
  z,
  nx: 0,
  ny: 1,
  nz: 0,
  hx: 0,
  hz: 1,
  width: 0.2,
  length: 0.3,
  ...more,
});

/** The four corners of a piece as [x, z]. */
function corners(marks: GroundMarks, piece: number): [number, number][] {
  const p = marks.mesh.geometry.getAttribute('position');
  return [0, 1, 2, 3].map((i) => [p.getX(piece * 4 + i), p.getZ(piece * 4 + i)]);
}

describe('GroundMarks', () => {
  it('lays a ribbon without gaps, as wide as the tyre, starting and ending pale', () => {
    const marks = new GroundMarks(64);
    const trail = new Trail();
    for (let i = 0; i <= 10; i++) marks.lay(trail, at(0, i * 0.5), i < 10 ? 1 : 0, 'rubber');
    expect(marks.count).toBe(10);
    expect(trail.on).toBe(false);
    const look = marks.mesh.geometry.getAttribute('aLook');
    expect(look.getX(0)).toBe(0);
    expect(look.getX(9 * 4 + 3)).toBe(0);
    for (let i = 0; i < 10; i++) {
      const [a, b, c, d] = corners(marks, i);
      expect(Math.abs(a[0] - b[0])).toBeCloseTo(0.2, 5);
      expect(c[1] - a[1]).toBeCloseTo(0.5, 5);
      if (i < 9) {
        expect(corners(marks, i + 1)[0]).toEqual(c);
        expect(corners(marks, i + 1)[1]).toEqual(d);
      }
    }
  });

  it('is as wide as the patch is long when the tyre slides sideways', () => {
    const marks = new GroundMarks(8);
    const trail = new Trail();
    marks.lay(trail, at(0, 0), 1, 'rubber');
    marks.lay(trail, at(0.5, 0), 1, 'rubber');
    const [a, b] = corners(marks, 0);
    expect(Math.abs(a[1] - b[1])).toBeCloseTo(0.3, 5);
  });

  it('waits until the wheel has come far enough, and starts again after a jump', () => {
    const marks = new GroundMarks(8);
    const trail = new Trail();
    for (let i = 0; i < 20; i++) marks.lay(trail, at(0, i * 0.01), 1, 'rubber');
    expect(marks.count).toBe(0);
    marks.lay(trail, at(0, 0.4), 1, 'rubber');
    marks.lay(trail, at(50, 0.4), 1, 'rubber');
    marks.lay(trail, at(50, 0.8), 1, 'rubber');
    expect(marks.count).toBe(2);
    for (const [x] of corners(marks, 1)) expect(Math.abs(x - 50)).toBeLessThan(0.2);
  });

  it('keeps the newest pieces when it is full, and sends only what is new to the card', () => {
    const marks = new GroundMarks(8);
    const trail = new Trail();
    const ranges = (): { start: number; count: number }[] =>
      (marks.mesh.geometry.getAttribute('position') as { updateRanges?: { start: number; count: number }[] })
        .updateRanges ?? [];
    for (let i = 0; i <= 6; i++) marks.lay(trail, at(0, i), 1, 'furrow');
    marks.update();
    expect(ranges()).toEqual([{ start: 0, count: 6 * 12 }]);
    ranges().length = 0;
    for (let i = 7; i <= 10; i++) marks.lay(trail, at(0, i), 1, 'furrow');
    marks.update();
    expect(ranges()).toEqual([
      { start: 0, count: 2 * 12 },
      { start: 6 * 12, count: 2 * 12 },
    ]);
    ranges().length = 0;
    marks.update();
    expect(ranges()).toEqual([]);
    expect(marks.count).toBe(8);
    expect(marks.mesh.geometry.drawRange.count).toBe(8 * 6);
    const z = Array.from({ length: 8 }, (_, i) => corners(marks, i)[2][1]).sort((a, b) => a - b);
    expect(z).toEqual([3, 4, 5, 6, 7, 8, 9, 10]);
  });
});
