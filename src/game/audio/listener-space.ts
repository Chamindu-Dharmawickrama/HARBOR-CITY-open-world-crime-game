import type { AmbienceInput, SoundscapeWeights } from '../../audio/ambience/ambience-mix';
import { approach } from '../../audio/spatial/attenuation';
import type { ReverbWeights } from '../../audio/mix/mixer';
import type { WeatherState } from '../../core/weather';
import type { DistrictId } from '../../world/gen/types';
import type { AudioRays } from './audio-rays';

/** How each district sounds (weights of the ambience soundscapes). */
const DISTRICT_PLACES: Readonly<Record<DistrictId, SoundscapeWeights>> = {
  meridian: { urban: 1, industrial: 0.1, residential: 0.1 },
  gantry: { urban: 0.25, industrial: 1, residential: 0 },
  linden: { urban: 0.15, industrial: 0, residential: 1 },
};
/** Bridges and open water. */
const OFFSHORE: SoundscapeWeights = { urban: 0.3, industrial: 0.35, residential: 0 };

/** Water sampling ring: radii (m) × directions, one sample per frame. */
const RING_RADII = [40, 110] as const;
const RING_DIRECTIONS = 8;
const RING_SAMPLES = RING_RADII.length * RING_DIRECTIONS;

interface MutableInput {
  places: SoundscapeWeights;
  water: number;
  hour: number;
  rain: number;
  wetness: number;
  wind: number;
  fog: number;
  enclosed: number;
  height: number;
  traffic: number;
}

export interface ListenerSpaceSources {
  readonly rays: AudioRays;
  readonly weather: WeatherState;
  districtAt(x: number, z: number): DistrictId | null;
  groundAt(x: number, z: number): number;
  isWater(x: number, z: number): boolean;
  hours(): number;
  /** Traffic density 0..1 at the listener (district curve × hour). */
  traffic(district: DistrictId | null): number;
}

/**
 * Where the listener is, for the ambience and the reverb: district soundscape weights, share of
 * open water around (a ring sampled one point per frame), a roof overhead and walls to the sides
 * (rays a few times a second), height above the ground, weather. Smoothed so walking past a
 * corner or a district edge crossfades instead of switching.
 */
export class ListenerSpace {
  readonly input: MutableInput = {
    places: { urban: 1, industrial: 0, residential: 0 },
    water: 0,
    hour: 12,
    rain: 0,
    wetness: 0,
    wind: 0,
    fog: 0,
    enclosed: 0,
    height: 0,
    traffic: 0.5,
  };
  readonly reverb: ReverbWeights = { street: 0.6, tunnel: 0, interior: 0 };
  /** 0..1: how much of the sides are walled in (street canyon). */
  canyon = 0;
  tunnel = 0;
  district: DistrictId | null = null;
  private readonly waterSamples = new Uint8Array(RING_SAMPLES);
  private ringIndex = 0;
  private rayTimer = 0;
  private roofTarget = 0;
  private tunnelTarget = 0;
  private canyonTarget = 0;

  constructor(private readonly sources: ListenerSpaceSources) {}

  get ambience(): AmbienceInput {
    return this.input;
  }

  /** Per frame at the listener (x, y, z) facing right-vector (rx, rz). */
  update(dt: number, x: number, y: number, z: number, rx: number, rz: number): void {
    const s = this.sources;
    const input = this.input;
    // District soundscape.
    const district = s.districtAt(x, z);
    this.district = district;
    const target = district ? DISTRICT_PLACES[district] : OFFSHORE;
    const places = input.places;
    places.urban = approach(places.urban, target.urban, 3, dt);
    places.industrial = approach(places.industrial, target.industrial, 3, dt);
    places.residential = approach(places.residential, target.residential, 3, dt);
    // Water ring.
    const i = this.ringIndex;
    this.ringIndex = (i + 1) % RING_SAMPLES;
    const radius = RING_RADII[Math.floor(i / RING_DIRECTIONS)];
    const angle = ((i % RING_DIRECTIONS) / RING_DIRECTIONS) * Math.PI * 2;
    this.waterSamples[i] = s.isWater(x + Math.cos(angle) * radius, z + Math.sin(angle) * radius) ? 1 : 0;
    let water = 0;
    for (let k = 0; k < RING_SAMPLES; k++) water += this.waterSamples[k];
    if (!district) water += RING_SAMPLES * 0.5;
    input.water = approach(input.water, Math.min(1, water / RING_SAMPLES), 1.5, dt);
    // Roof and walls, a few times a second.
    this.rayTimer -= dt;
    if (this.rayTimer <= 0) {
      this.rayTimer = 0.2;
      const up = s.rays.distance(x, y, z, 0, 1, 0, 40);
      const left = s.rays.distance(x, y, z, -rx, 0, -rz, 40);
      const right = s.rays.distance(x, y, z, rx, 0, rz, 40);
      this.roofTarget = up < 30 ? 1 : 0;
      this.tunnelTarget = up < 14 && left < 16 && right < 16 ? 1 : 0;
      this.canyonTarget = (Math.max(0, 1 - left / 40) + Math.max(0, 1 - right / 40)) / 2;
    }
    input.enclosed = approach(input.enclosed, this.roofTarget, 0.4, dt);
    this.tunnel = approach(this.tunnel, this.tunnelTarget, 0.4, dt);
    this.canyon = approach(this.canyon, this.canyonTarget, 0.6, dt);
    const r = this.reverb;
    r.tunnel = this.tunnel;
    r.street = (0.3 + 0.6 * this.canyon) * (1 - this.tunnel);
    r.interior = input.enclosed * (1 - this.tunnel) * 0.7;
    // Height, clock, weather, traffic.
    input.height = Math.max(0, y - s.groundAt(x, z));
    input.hour = s.hours();
    const w = s.weather;
    input.rain = w.current.rain;
    input.wetness = w.wetness;
    input.wind = w.current.wind;
    input.fog = w.current.fog;
    input.traffic = s.traffic(district);
  }
}
