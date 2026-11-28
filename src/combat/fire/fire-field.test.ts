import { describe, expect, it } from 'vitest';
import { Rng } from '../../core/rng';
import { solveThrow, sampleArc, GRAVITY } from '../projectiles/ballistics';
import { FIRE, FireField } from './fire-field';

const flat = (): number => 0;

describe('fire field', () => {
  it('spreads from the impact point to a few patches, then burns out', () => {
    const field = new FireField();
    const rng = new Rng(3);
    field.ignite(0, 0, 0, rng);
    let peak = 0;
    for (let t = 0; t < 3; t += 1 / 60) {
      field.step(1 / 60, rng, flat);
      peak = Math.max(peak, field.patches.length);
    }
    expect(peak).toBeGreaterThanOrEqual(4);
    expect(peak).toBeLessThanOrEqual(1 + FIRE.rootSpreads * (1 + FIRE.childSpreads));
    // Every patch stays near the bottle.
    for (const p of field.patches) expect(Math.hypot(p.x, p.z)).toBeLessThan(4);
    expect(field.strengthAt(0, 0, 0)).toBeGreaterThan(0.9);
    for (let t = 0; t < 12; t += 1 / 60) field.step(1 / 60, rng, flat);
    expect(field.patches).toHaveLength(0);
    expect(field.strengthAt(0, 0, 0)).toBe(0);
  });

  it('does not spread onto water or up walls', () => {
    const field = new FireField();
    const rng = new Rng(9);
    // Only the half-plane x < 0.5 is walkable ground.
    const probe = (x: number): number | null => (x < 0.5 ? 0 : null);
    field.ignite(0, 0, 0, rng);
    for (let t = 0; t < 2; t += 1 / 60) field.step(1 / 60, rng, probe);
    for (const p of field.patches) expect(p.x).toBeLessThan(0.5);
    const cliff = new FireField();
    cliff.ignite(0, 0, 0, rng);
    for (let t = 0; t < 2; t += 1 / 60) cliff.step(1 / 60, rng, () => 3);
    expect(cliff.patches).toHaveLength(1);
  });

  it('fades in and out', () => {
    const field = new FireField();
    field.ignite(0, 0, 0, new Rng(1));
    expect(field.strengthAt(0, 0, 0)).toBe(0);
    field.step(0.1, new Rng(1), () => null);
    expect(field.strengthAt(0, 0, 0)).toBeCloseTo(0.4, 1);
    expect(field.strengthAt(0, 5, 0)).toBe(0);
  });
});

describe('ballistics', () => {
  it('lands a throw on the target along the low arc', () => {
    const v = { x: 0, y: 0, z: 0 };
    expect(solveThrow(0, 1.5, 0, 12, 0, 5, 17, v)).toBe(true);
    expect(Math.hypot(v.x, v.y, v.z)).toBeCloseTo(17);
    // Integrate the flight and find where it crosses y = 0.
    const horizontal = Math.hypot(v.x, v.z);
    const t = (v.y + Math.sqrt(v.y * v.y + 2 * GRAVITY * 1.5)) / GRAVITY;
    expect(horizontal * t).toBeCloseTo(13, 1);
    expect(Math.atan2(v.y, horizontal)).toBeLessThan(Math.PI / 4);
  });

  it('throws at 45° toward targets out of reach', () => {
    const v = { x: 0, y: 0, z: 0 };
    expect(solveThrow(0, 0, 0, 0, 0, 200, 17, v)).toBe(false);
    expect(v.y).toBeCloseTo(v.z);
  });

  it('samples the arc down to the floor', () => {
    const out = new Float32Array(90);
    const n = sampleArc(0, 1.5, 0, 0, 5, 10, 0.05, 30, 0, out);
    expect(n).toBeGreaterThan(5);
    expect(out[(n - 1) * 3 + 1]).toBeLessThan(0.1);
    expect(out[1]).toBeCloseTo(1.5);
  });
});
