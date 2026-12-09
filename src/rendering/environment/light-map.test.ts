import { describe, expect, it } from 'vitest';
import { bakeLightMap, sampleLightMap } from './light-map';

const BOUNDS = { minX: -100, minZ: -50, maxX: 100, maxZ: 50 };

describe('bakeLightMap', () => {
  it('puts a pool under each lamp that fades to nothing at its radius', () => {
    const map = bakeLightMap([{ x: 10, z: 4, radius: 9, strength: 0.8 }], BOUNDS);
    expect(map.width).toBe(100);
    expect(map.height).toBe(50);
    expect(sampleLightMap(map, 10, 4)).toBeGreaterThan(0.7);
    expect(sampleLightMap(map, 14, 4)).toBeGreaterThan(0.2);
    expect(sampleLightMap(map, 14, 4)).toBeLessThan(sampleLightMap(map, 10, 4));
    expect(sampleLightMap(map, 21, 4)).toBe(0);
    expect(sampleLightMap(map, -60, -20)).toBe(0);
  });

  it('adds overlapping pools and saturates at full brightness', () => {
    const one = bakeLightMap([{ x: 0, z: 0, radius: 8, strength: 0.6 }], BOUNDS);
    const two = bakeLightMap(
      [
        { x: 0, z: 0, radius: 8, strength: 0.6 },
        { x: 2, z: 0, radius: 8, strength: 0.6 },
      ],
      BOUNDS,
    );
    expect(sampleLightMap(two, 1, 0)).toBeGreaterThan(sampleLightMap(one, 1, 0));
    expect(sampleLightMap(two, 1, 0)).toBeLessThanOrEqual(1);
  });

  it('ignores lamps outside the map and maps world to texture space', () => {
    const map = bakeLightMap([{ x: 500, z: 0, radius: 9, strength: 1 }], BOUNDS);
    expect(map.data.every((v) => v === 0)).toBe(true);
    // The shader lookup: (x - minX) * scaleX spans 0..1 across the map.
    expect((BOUNDS.maxX - map.transform.x) * map.transform.z).toBeCloseTo(1, 6);
  });
});
