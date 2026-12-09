import { describe, expect, it } from 'vitest';
import { Rng } from './rng';
import { WEATHER, WEATHER_KINDS, WEATHER_NEXT, WEATHER_TIMING, WeatherState } from './weather';

const run = (w: WeatherState, seconds: number, hoursPerSecond = 0, dt = 1 / 60): void => {
  for (let t = 0; t < seconds; t += dt) w.step(dt, hoursPerSecond * dt);
};

describe('WeatherState', () => {
  it('blends smoothly from one kind to another over the transition', () => {
    const w = new WeatherState(new Rng(1), 'clear');
    w.auto = false;
    w.set('storm', 10);
    let prev = w.current.clouds;
    for (let i = 0; i < 600; i++) {
      w.step(1 / 60, 0);
      expect(w.current.clouds).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = w.current.clouds;
    }
    expect(w.settled()).toBe(true);
    expect(w.current).toEqual(WEATHER.storm);
  });

  it('switches at once with a zero transition, soaking the city for rain', () => {
    const w = new WeatherState(new Rng(1), 'clear');
    w.set('rain', 0);
    expect(w.current.rain).toBe(WEATHER.rain.rain);
    expect(w.wetness).toBe(1);
    expect(w.puddles).toBe(1);
    w.set('clear', 0);
    expect(w.wetness).toBe(0);
  });

  it('gets wet in the rain, puddles lag behind, and everything dries afterwards', () => {
    const w = new WeatherState(new Rng(2), 'clear');
    w.auto = false;
    w.set('storm', 1);
    run(w, WEATHER_TIMING.soak * 0.5);
    expect(w.wetness).toBeGreaterThan(0.3);
    expect(w.puddles).toBeLessThan(w.wetness);
    run(w, WEATHER_TIMING.soak * 3);
    expect(w.wetness).toBe(1);
    expect(w.puddles).toBeGreaterThan(0.9);
    w.set('clear', 1);
    run(w, WEATHER_TIMING.dry * 1.2);
    expect(w.wetness).toBe(0);
    expect(w.puddles).toBeLessThan(0.05);
  });

  it('strikes lightning in storms and hears the thunder after the sound has travelled', () => {
    const w = new WeatherState(new Rng(3), 'storm');
    w.auto = false;
    let strikes = 0;
    let heard = 0;
    let maxFlash = 0;
    for (let t = 0; t < 120; t += 1 / 60) {
      w.step(1 / 60, 0, 100, -50);
      strikes += w.strikes.length;
      heard += w.heard.length;
      maxFlash = Math.max(maxFlash, w.flash);
      for (const s of w.strikes) {
        expect(s.distance).toBeGreaterThanOrEqual(WEATHER_TIMING.strikeMin);
        expect(Math.hypot(s.x - 100, s.z + 50)).toBeCloseTo(s.distance, 6);
      }
    }
    // 5 a minute for 2 minutes, give or take.
    expect(strikes).toBeGreaterThan(4);
    expect(strikes).toBeLessThan(20);
    expect(heard).toBeGreaterThan(0);
    expect(heard).toBeLessThanOrEqual(strikes);
    expect(maxFlash).toBeGreaterThan(0.3);
    const clear = new WeatherState(new Rng(3), 'clear');
    clear.auto = false;
    run(clear, 120);
    expect(clear.flash).toBe(0);
  });

  it('cycles automatically through allowed kinds, holding each a few game hours', () => {
    const w = new WeatherState(new Rng(9), 'clear');
    const seen = new Set<string>();
    let changes = 0;
    let last = w.kind;
    // 3 game days at one game minute per second.
    for (let t = 0; t < 3 * 24 * 60; t += 0.5) {
      w.step(0.5, 0.5 / 60);
      if (w.kind !== last) {
        expect(WEATHER_NEXT[last][w.kind]).toBeGreaterThan(0);
        changes++;
        last = w.kind;
      }
      seen.add(w.kind);
    }
    expect(changes).toBeGreaterThan(5);
    expect(changes).toBeLessThan(30);
    expect(seen.size).toBeGreaterThanOrEqual(3);
  });

  it('is deterministic for a seed', () => {
    const a = new WeatherState(new Rng(5), 'overcast');
    const b = new WeatherState(new Rng(5), 'overcast');
    for (let i = 0; i < 5000; i++) {
      a.step(0.5, 0.01);
      b.step(0.5, 0.01);
    }
    expect(a.kind).toBe(b.kind);
    expect(a.wetness).toBe(b.wetness);
  });

  it('every kind has a successor table', () => {
    for (const k of WEATHER_KINDS) expect(Object.keys(WEATHER_NEXT[k]).length).toBeGreaterThan(0);
  });
});
