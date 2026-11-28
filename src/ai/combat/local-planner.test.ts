import { describe, expect, it } from 'vitest';
import { LocalPlanner, type PlannerProbes, type Waypoint } from './local-planner';

/** Boxes on a plane; a body has radius 0.35. */
function world(boxes: { x0: number; z0: number; x1: number; z1: number }[]): PlannerProbes {
  const inside = (x: number, z: number, m: number): boolean =>
    boxes.some((b) => x > b.x0 - m && x < b.x1 + m && z > b.z0 - m && z < b.z1 + m);
  return {
    blocked: (x, _y, z) => inside(x, z, 0.35),
    walkable: (ax, _y, az, bx, bz) => {
      const n = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.1);
      for (let i = 0; i <= n; i++) {
        const t = n === 0 ? 0 : i / n;
        if (inside(ax + (bx - ax) * t, az + (bz - az) * t, 0.34)) return false;
      }
      return true;
    },
  };
}

function walkPath(probes: PlannerProbes, fx: number, fz: number, path: readonly Waypoint[]): boolean {
  let x = fx;
  let z = fz;
  for (const w of path) {
    if (!probes.walkable(x, 0, z, w.x, w.z)) return false;
    x = w.x;
    z = w.z;
  }
  return true;
}

/** Tests plan in one go: no per-tick budget (the game spreads work over ticks). */
function unlimited(p: LocalPlanner): LocalPlanner {
  p.maxProbesPerTick = Infinity;
  p.maxWorkPerTick = Infinity;
  return p;
}

describe('local planner', () => {
  it('goes straight when the way is clear', () => {
    const p = unlimited(new LocalPlanner(world([])));
    const out: Waypoint[] = [];
    expect(p.plan(0, 0, 0, 10, 4, out)).toBe(true);
    expect(out).toEqual([{ x: 10, z: 4 }]);
  });

  it('threads a row of obstacles with a few straight legs', () => {
    const probes = world([
      { x0: -3, z0: 4, x1: 3, z1: 5 },
      { x0: 2, z0: 10, x1: 9, z1: 11 },
      { x0: -9, z0: 16, x1: -1, z1: 17 },
    ]);
    const p = unlimited(new LocalPlanner(probes));
    const out: Waypoint[] = [];
    expect(p.plan(0, 0, 0, 0, 22, out)).toBe(true);
    expect(out.length).toBeGreaterThan(1);
    expect(out.length).toBeLessThan(8);
    expect(out[out.length - 1]).toEqual({ x: 0, z: 22 });
    expect(walkPath(probes, 0, 0, out)).toBe(true);
  });

  it('reaches a spot right beside a wall (its cell inside the margin)', () => {
    const probes = world([{ x0: -5, z0: 10, x1: 5, z1: 10.5 }]);
    const p = unlimited(new LocalPlanner(probes));
    const out: Waypoint[] = [];
    expect(p.plan(0, 0, 0, 0, 11.05, out)).toBe(true);
    expect(out[out.length - 1]).toEqual({ x: 0, z: 11.05 });
  });

  it('budgets work per tick: a plan that runs out fails until the next tick', () => {
    const probes = world([{ x0: -5, z0: 10, x1: 5, z1: 10.5 }]);
    const p = new LocalPlanner(probes);
    p.maxProbesPerTick = 20;
    const out: Waypoint[] = [];
    let tries = 0;
    while (!p.plan(0, 0, 0, 0, 13, out) && tries < 50) {
      p.tick(1 / 60);
      tries++;
    }
    expect(tries).toBeGreaterThan(0);
    expect(tries).toBeLessThan(50);
    expect(out[out.length - 1]).toEqual({ x: 0, z: 13 });
  });

  it('gives up on an enclosed goal within its budget, and caches probes', () => {
    const probes = world([
      { x0: -4, z0: 4, x1: 4, z1: 4.5 },
      { x0: -4, z0: 11.5, x1: 4, z1: 12 },
      { x0: -4.5, z0: 4, x1: -4, z1: 12 },
      { x0: 4, z0: 4, x1: 4.5, z1: 12 },
    ]);
    const p = unlimited(new LocalPlanner(probes));
    const out: Waypoint[] = [];
    expect(p.plan(0, 0, -6, 0, 8, out, 400)).toBe(false);
    const probesUsed = p.probes;
    p.plan(0, 0, -6, 0, 8, out, 400);
    expect(p.probes).toBe(probesUsed);
  });
});
