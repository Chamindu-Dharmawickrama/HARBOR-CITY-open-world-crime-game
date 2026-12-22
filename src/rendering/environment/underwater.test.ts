import { describe, expect, it } from 'vitest';
import { createSkyState, type SkyState } from './sky-model';
import { createUnderwaterLook, evaluateUnderwater, UNDERWATER, underwaterTransmittance } from './underwater';

function sky(noon: boolean): SkyState {
  const s = createSkyState();
  s.keyIntensity = noon ? UNDERWATER.noonKey : 0.2;
  s.moonKey = !noon;
  s.hemiIntensity = noon ? UNDERWATER.dayHemi : 0.12;
  s.zenith.setRGB(0.25, 0.45, 0.9);
  s.horizon.setRGB(0.6, 0.7, 0.85);
  return s;
}

describe('underwater look', () => {
  it('hides the city beyond a couple of dozen metres, but not what is close', () => {
    const look = evaluateUnderwater(sky(true), 2, 0, createUnderwaterLook());
    expect(underwaterTransmittance(look.extinction, 3)).toBeGreaterThan(0.6);
    expect(underwaterTransmittance(look.extinction, 25)).toBeLessThan(0.1);
    // Red goes first, blue-green carries farthest.
    expect(underwaterTransmittance(look.extinction, 10, 0)).toBeLessThan(
      underwaterTransmittance(look.extinction, 10, 2),
    );
  });

  it('is green-blue, darker with depth and at night, never black', () => {
    const shallow = evaluateUnderwater(sky(true), 1, 0, createUnderwaterLook());
    const deep = evaluateUnderwater(sky(true), 10, 0, createUnderwaterLook());
    const night = evaluateUnderwater(sky(false), 1, 0, createUnderwaterLook());
    expect(shallow.color.g).toBeGreaterThan(shallow.color.r * 3);
    expect(deep.light).toBeLessThan(shallow.light * 0.6);
    expect(night.light).toBeLessThan(shallow.light * 0.2);
    expect(night.light).toBeGreaterThan(0);
    expect(night.caustics).toBe(0);
    expect(shallow.caustics).toBeGreaterThan(0.9);
  });

  it('rain stirs the water up: murkier, fewer caustics', () => {
    const clear = evaluateUnderwater(sky(true), 2, 0, createUnderwaterLook());
    const storm = evaluateUnderwater(sky(true), 2, 1, createUnderwaterLook());
    expect(storm.extinction).toBeGreaterThan(clear.extinction * 1.4);
    expect(storm.caustics).toBeLessThan(clear.caustics * 0.5);
  });

  it('shows the sky brighter than the water in the window overhead', () => {
    const look = evaluateUnderwater(sky(true), 2, 0, createUnderwaterLook());
    expect(look.surfaceSky.g).toBeGreaterThan(look.color.g * 2);
    expect(look.surfaceDeep.g).toBeLessThan(look.color.g);
  });
});
