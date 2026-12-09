import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { HeightFog, heightFogAmount, installHeightFog } from './height-fog';

describe('height fog', () => {
  it('thickens with distance and thins with altitude', () => {
    const d = 0.004;
    expect(heightFogAmount(d, 2, 0, 0)).toBe(0);
    expect(heightFogAmount(d, 2, 400, 0)).toBeGreaterThan(heightFogAmount(d, 2, 100, 0));
    // From a rooftop, the same distance is clearer than along the street.
    expect(heightFogAmount(d, 120, 300, 0)).toBeLessThan(heightFogAmount(d, 2, 300, 0) * 0.3);
    // Looking down from above crosses denser air than looking up from the same point.
    expect(heightFogAmount(d, 60, 300, -55)).toBeGreaterThan(heightFogAmount(d, 60, 300, 55));
  });

  it('matches the flat exponential law for a level ray at sea level', () => {
    expect(heightFogAmount(0.002, 0, 500, 0)).toBeCloseTo(1 - Math.exp(-1), 6);
  });

  it('stays finite for extreme rays and is continuous through a level ray', () => {
    for (const rise of [-1e6, -1, -1e-6, 0, 1e-6, 1, 1e6]) {
      const v = heightFogAmount(0.01, 5, 2000, rise);
      expect(Number.isFinite(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
    expect(heightFogAmount(0.003, 5, 800, 1e-5)).toBeCloseTo(heightFogAmount(0.003, 5, 800, -1e-5), 6);
  });

  it('carries density and edge in the THREE.Fog fields and patches the fog chunks once', () => {
    const fog = new HeightFog(0xffffff, 0.003, 900);
    expect(fog.near).toBe(0.003);
    expect(fog.far).toBe(900);
    fog.density = 0.01;
    fog.edge = 1200;
    expect(fog.near).toBe(0.01);
    expect(fog.far).toBe(1200);
    installHeightFog();
    const chunks = THREE.ShaderChunk as unknown as Record<string, string>;
    const fragment = chunks['fog_fragment'];
    installHeightFog();
    expect(chunks['fog_fragment']).toBe(fragment);
    expect(chunks['fog_pars_vertex']).toContain('vFogRay');
  });
});
