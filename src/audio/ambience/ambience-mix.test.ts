import { describe, expect, it } from 'vitest';
import {
  ambienceMix,
  createAmbienceMix,
  daylightFactor,
  nightlifeFactor,
  type AmbienceInput,
} from './ambience-mix';

function input(overrides: Partial<AmbienceInput> = {}): AmbienceInput {
  return {
    places: { urban: 0, industrial: 0, residential: 1 },
    water: 0,
    hour: 12,
    rain: 0,
    wetness: 0,
    wind: 2,
    fog: 0,
    enclosed: 0,
    height: 1.7,
    traffic: 0.5,
    ...overrides,
  };
}

const mix = (overrides: Partial<AmbienceInput> = {}) => ambienceMix(input(overrides), createAmbienceMix());

describe('ambience mix', () => {
  it('follows the hour: birds by day, crickets and nightlife by night', () => {
    expect(daylightFactor(12)).toBe(1);
    expect(daylightFactor(1)).toBe(0);
    expect(nightlifeFactor(23.5)).toBeGreaterThan(0.9);
    expect(nightlifeFactor(12)).toBe(0);
    const noon = mix();
    const midnight = mix({ hour: 0 });
    expect(noon.birdsPerMinute).toBeGreaterThan(3);
    expect(midnight.birdsPerMinute).toBe(0);
    expect(midnight.crickets).toBeGreaterThan(0.8);
    expect(noon.crickets).toBe(0);
    expect(mix({ hour: 6.5 }).birdsPerMinute).toBeGreaterThan(noon.birdsPerMinute);
    const downtownNight = mix({ hour: 23, places: { urban: 1, industrial: 0, residential: 0 } });
    expect(downtownNight.nightlife).toBeGreaterThan(0.8);
  });

  it('follows the district: traffic downtown, gulls and foghorns by the docks', () => {
    const downtown = mix({ places: { urban: 1, industrial: 0, residential: 0 } });
    const suburbs = mix();
    const docks = mix({ places: { urban: 0, industrial: 1, residential: 0 }, water: 0.6 });
    expect(downtown.traffic).toBeGreaterThan(suburbs.traffic);
    expect(downtown.hornsPerMinute).toBeGreaterThan(suburbs.hornsPerMinute);
    expect(docks.gullsPerMinute).toBeGreaterThan(suburbs.gullsPerMinute);
    expect(docks.foghornsPerMinute).toBeGreaterThan(0);
    expect(suburbs.foghornsPerMinute).toBe(0);
    expect(docks.hum).toBeGreaterThan(0);
    expect(docks.water).toBeGreaterThan(0.3);
  });

  it('follows the weather: rain with its intensity, drips with wetness, fog brings foghorns', () => {
    expect(mix().rain).toBe(0);
    const drizzle = mix({ rain: 0.3, wetness: 0.4 });
    const storm = mix({ rain: 1, wetness: 1, wind: 13 });
    expect(storm.rain).toBeGreaterThan(drizzle.rain);
    expect(storm.drips).toBeGreaterThan(drizzle.drips);
    expect(storm.wind).toBeGreaterThan(drizzle.wind);
    expect(storm.birdsPerMinute).toBe(0);
    expect(mix({ hour: 0, rain: 1 }).crickets).toBe(0);
    const harbour = { places: { urban: 0, industrial: 1, residential: 0 }, water: 1 };
    expect(mix({ ...harbour, fog: 1 }).foghornsPerMinute).toBeGreaterThan(mix(harbour).foghornsPerMinute * 3);
  });

  it('muffles the outside under a roof and thins street sound with altitude', () => {
    const tunnel = mix({ enclosed: 1, rain: 1 });
    const open = mix({ rain: 1 });
    expect(tunnel.rain).toBeLessThan(open.rain * 0.5);
    expect(mix({ enclosed: 1 }).birdsPerMinute).toBe(0);
    const high = mix({ height: 200, places: { urban: 1, industrial: 0, residential: 0 } });
    const low = mix({ places: { urban: 1, industrial: 0, residential: 0 } });
    expect(high.hornsPerMinute).toBeLessThan(low.hornsPerMinute * 0.3);
    expect(high.traffic).toBeLessThan(low.traffic);
  });
});
