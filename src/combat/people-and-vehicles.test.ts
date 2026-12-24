import { describe, expect, it } from 'vitest';
import { STRUCK, struckAt } from './people-and-vehicles';

const KMH = 1 / 3.6;

describe('what a vehicle does to somebody on foot', () => {
  it('shoves, nudges, makes them stumble, throws them', () => {
    expect(struckAt(1)).toBeNull();
    expect(struckAt(2)).toEqual({ result: 'nudged', damage: 0 });
    expect(struckAt(3)?.result).toBe('stumbles');
    expect(struckAt(STRUCK.thrown)?.result).toBe('thrown');
  });

  it('hurts more the faster it is, and is deadly in town', () => {
    const damage = (kmh: number): number => struckAt(kmh * KMH)?.damage ?? 0;
    expect(damage(12)).toBeLessThan(10);
    expect(damage(30)).toBeGreaterThan(35);
    expect(damage(30)).toBeLessThan(60);
    expect(damage(42)).toBeLessThan(100);
    expect(damage(50)).toBeGreaterThan(100);
  });
});
