import { seedFrom } from '../core/rng';
import { parseHours } from '../core/time-of-day';
import { isWeatherKind, type WeatherKind } from '../core/weather';
import type { GpuPreference } from '../rendering/game-renderer';
import { isSaveSlot, type SaveSlot } from '../save/save-game';
import { isQualityPresetName, type QualityPresetName } from '../rendering/quality';

export const DEFAULT_WORLD_SEED = 74613;

export interface UrlParams {
  /** Show the developer overlay at boot. */
  debug: boolean;
  /** Install the automation API (window.__HARBOR__). */
  test: boolean;
  seed: number;
  preset: QualityPresetName;
  /** The preset came from the URL (otherwise the graphics setting picks it). */
  presetExplicit: boolean;
  /** Benchmark scenario to run, or null for normal play. */
  bench: string | null;
  gpu: GpuPreference;
  /** Which scene to load: the streamed city (default), the M0 physics playground or the character lab. */
  scene: 'city' | 'playground' | 'lab';
  /** Start time of day (hours), or null for the default. */
  time: number | null;
  /** Pinned weather (holds the cycle), or null for the normal cycle. */
  weather: WeatherKind | null;
  /** Show the title menu in test mode too (normal play always shows it). */
  title: boolean;
  /** Load this save slot at boot (set when a save from another city seed reloads the page). */
  load: SaveSlot | null;
  /**
   * What an exception in a system or an event handler does: `contain` reports it and the game goes on,
   * `stop` ends the game at once. Null: contain for players, stop in tests and development.
   */
  faults: 'contain' | 'stop' | null;
}

function flag(params: URLSearchParams, name: string): boolean {
  if (!params.has(name)) return false;
  const value = (params.get(name) ?? '').toLowerCase();
  return value === '' || value === '1' || value === 'true' || value === 'on' || value === 'yes';
}

export function parseUrlParams(search: string): UrlParams {
  const params = new URLSearchParams(search);
  const presetRaw = (params.get('preset') ?? '').toLowerCase();
  const seedRaw = params.get('seed');
  const gpuRaw = params.get('gpu');
  const bench = params.get('bench');
  const timeRaw = params.get('time');
  const weatherRaw = (params.get('weather') ?? '').toLowerCase();
  const loadRaw = params.get('load') ?? '';
  const faults = params.get('faults');
  return {
    debug: flag(params, 'debug'),
    test: flag(params, 'test'),
    seed:
      seedRaw === null || seedRaw === ''
        ? DEFAULT_WORLD_SEED
        : seedFrom(/^\d+$/.test(seedRaw) ? Number(seedRaw) : seedRaw),
    preset: isQualityPresetName(presetRaw) ? presetRaw : 'medium',
    presetExplicit: isQualityPresetName(presetRaw),
    bench: bench === null || bench === '' ? null : bench,
    gpu: gpuRaw === 'low-power' || gpuRaw === 'high-performance' ? gpuRaw : 'default',
    scene:
      params.get('scene') === 'playground' ? 'playground' : params.get('scene') === 'lab' ? 'lab' : 'city',
    time: timeRaw === null ? null : parseHours(timeRaw),
    weather: isWeatherKind(weatherRaw) ? weatherRaw : null,
    title: flag(params, 'title'),
    load: isSaveSlot(loadRaw) ? loadRaw : null,
    faults: faults === 'contain' || faults === 'stop' ? faults : null,
  };
}
