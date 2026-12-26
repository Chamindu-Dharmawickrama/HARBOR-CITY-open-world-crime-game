import { describe, expect, it } from 'vitest';
import { SURFACES } from '../../content/surfaces';
import { createWheelTrace, traceOf, WHEEL_TRACES, type WheelTrace } from './wheel-traces';

type Wheel = Parameters<typeof traceOf>[0];
const ROLLING: Wheel = {
  front: false,
  grounded: true,
  slip: 0.1,
  slide: 0.2,
  surface: SURFACES.asphalt,
  flat: false,
  detached: false,
};

const trace = (wheel: Partial<Wheel>, speed = 20, wetness = 0): WheelTrace => {
  const out = createWheelTrace();
  traceOf({ ...ROLLING, ...wheel }, speed, wetness, 0.22, out);
  return out;
};
const NOTHING = { mark: 0, smoke: 0, dust: 0, soil: 0, spray: 0, sparks: 0 };

describe('what a wheel leaves behind', () => {
  it('nothing on dry asphalt while it rolls, and nothing in the air', () => {
    expect(trace({})).toMatchObject(NOTHING);
    expect(trace({ grounded: false, slip: 9, slide: 15, surface: SURFACES.gravel })).toMatchObject(NOTHING);
  });

  it('a darker mark with more slip, and smoke once it slides fast', () => {
    const marks = [0.5, 0.8, 1.2, 3].map((slip) => trace({ slip, slide: 2 }).mark);
    for (let i = 1; i < marks.length; i++) expect(marks[i]).toBeGreaterThan(marks[i - 1]);
    expect(marks[3]).toBe(1);
    expect(trace({ slip: 3, slide: 4 }).smoke).toBe(0);
    expect(trace({ slip: 9, slide: 15 }).smoke).toBe(WHEEL_TRACES.smoke);
  });

  it('water washes the marks away and turns smoke into spray', () => {
    const locked = { slip: 9, slide: 15 };
    expect(trace(locked, 20, 1).mark).toBeLessThan(0.3);
    expect(trace(locked, 20, 1).smoke).toBe(0);
    expect(trace({}, 20, 1).spray).toBeGreaterThan(trace({}, 12, 1).spray);
    expect(trace({}, 12, 1).spray).toBeGreaterThan(0);
    expect(trace({}, 5, 1).spray).toBe(0);
  });

  it('loose ground: a furrow everywhere, dust while it is dry, more of it on gravel', () => {
    for (const surface of [SURFACES.grass, SURFACES.gravel]) {
      expect(trace({ surface }).kind).toBe('furrow');
      expect(trace({ surface }).mark).toBe(WHEEL_TRACES.rolling);
      expect(trace({ surface }).dust).toBeGreaterThan(0);
      expect(trace({ surface }, 20, 1).dust).toBe(0);
      expect(trace({ surface, slip: 2, slide: 3 }).soil).toBeGreaterThan(0);
    }
    expect(trace({ surface: SURFACES.gravel }).dust).toBeGreaterThan(trace({ surface: SURFACES.grass }).dust);
  });

  it('bare metal: sparks on the road, a thin scratch, neither on grass nor at walking pace', () => {
    expect(trace({ detached: true }).sparks).toBeGreaterThan(10);
    expect(trace({ detached: true }).width).toBe(WHEEL_TRACES.scratch);
    expect(trace({ flat: true }).sparks).toBeGreaterThan(10);
    expect(trace({ detached: true }, 1.5).sparks).toBe(0);
    expect(trace({ detached: true, surface: SURFACES.grass }).sparks).toBe(0);
  });
});
