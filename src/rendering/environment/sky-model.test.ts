import { describe, expect, it } from 'vitest';
import { createSkyBody, moonIllumination, moonPhase, moonPosition, sunPosition } from '../../core/celestial';
import { WEATHER, type WeatherKind } from '../../core/weather';
import { createSkyState, evaluateSky, SKY, type SkyState } from './sky-model';

function sky(hours: number, weather: WeatherKind = 'clear', flash = 0, day = 0): SkyState {
  const sun = sunPosition(hours, createSkyBody());
  const moon = moonPosition(day, hours, createSkyBody());
  return evaluateSky(
    { sun, moon, moonLight: moonIllumination(moonPhase(day, hours)), weather: WEATHER[weather], flash },
    createSkyState(),
  );
}

const lum = (c: { r: number; g: number; b: number }): number => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

describe('evaluateSky', () => {
  it('is bright and sunlit at noon, dark and moonlit at midnight', () => {
    const noon = sky(12.75);
    const night = sky(0.5);
    expect(noon.moonKey).toBe(false);
    expect(noon.keyIntensity).toBeGreaterThan(2.5);
    expect(noon.night).toBe(0);
    expect(noon.stars).toBe(0);
    expect(night.moonKey).toBe(true);
    expect(night.keyIntensity).toBeLessThan(0.4);
    expect(night.night).toBe(1);
    expect(night.stars).toBeGreaterThan(0.5);
    expect(lum(night.zenith)).toBeLessThan(lum(noon.zenith) * 0.05);
    expect(night.exposure).toBeGreaterThan(noon.exposure);
  });

  it('paints a warm horizon at sunset', () => {
    const dusk = sky(19.5);
    expect(dusk.horizon.r).toBeGreaterThan(dusk.horizon.b * 1.5);
  });

  it('changes continuously through the whole day (no light or shadow pops)', () => {
    let prev = sky(0);
    for (let m = 1; m <= 24 * 60; m++) {
      const s = sky(m / 60);
      expect(Math.abs(s.keyIntensity - prev.keyIntensity)).toBeLessThan(0.1);
      expect(Math.abs(s.hemiIntensity - prev.hemiIntensity)).toBeLessThan(0.03);
      expect(Math.abs(s.exposure - prev.exposure)).toBeLessThan(0.03);
      expect(Math.abs(s.night - prev.night)).toBeLessThan(0.05);
      expect(Math.abs(lum(s.horizon) - lum(prev.horizon))).toBeLessThan(0.03);
      // When the key light switches between sun and moon it is (nearly) off.
      if (s.moonKey !== prev.moonKey) expect(Math.max(s.keyIntensity, prev.keyIntensity)).toBeLessThan(0.02);
      expect(s.keyDir.y).toBeGreaterThanOrEqual(Math.sin(SKY.minKeyElevation) - 1e-9);
      expect(s.keyDir.length()).toBeCloseTo(1, 6);
      prev = s;
    }
  });

  it('weather dims the sun, greys the sky and thickens the fog', () => {
    const clear = sky(12);
    const storm = sky(12, 'storm');
    const fog = sky(12, 'fog');
    expect(storm.keyIntensity).toBeLessThan(clear.keyIntensity * 0.25);
    expect(storm.fogDensity).toBeGreaterThan(clear.fogDensity * 4);
    expect(fog.fogDensity).toBeGreaterThan(storm.fogDensity);
    // Fog at 300 m hides most of the view in ground fog.
    expect(1 - Math.exp(-fog.fogDensity * 300)).toBeGreaterThan(0.9);
    // In clear air 300 m stays mostly visible.
    expect(1 - Math.exp(-clear.fogDensity * 300)).toBeLessThan(0.2);
    const sat = (c: { r: number; b: number }) => c.b - c.r;
    expect(sat(storm.zenith)).toBeLessThan(sat(clear.zenith));
    // Lights come on under a storm sky, even by day.
    expect(storm.night).toBeGreaterThan(0.4);
    expect(storm.stars).toBe(0);
  });

  it('a lightning flash lights the sky and the ambient light', () => {
    const calm = sky(23, 'storm');
    const flash = sky(23, 'storm', 1);
    expect(flash.hemiIntensity).toBeGreaterThan(calm.hemiIntensity + 1);
    expect(lum(flash.horizon)).toBeGreaterThan(lum(calm.horizon) + 0.2);
  });
});
