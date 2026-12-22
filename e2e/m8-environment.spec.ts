import { expect, test, type Page } from '@playwright/test';
import { bootGame, probe, runCommand, screenshot, waitTicks } from './helpers';

interface EnvironmentProbe {
  hours: number;
  weather: string;
  blend: number;
  auto: boolean;
  wetness: number;
  puddles: number;
  flash: number;
  night: number;
  exposure: number;
  fogDensity: number;
  keyIntensity: number;
  moonKey: boolean;
  envBuilds: number;
  lamps: number;
  passes: string[];
  rain: { streaks: boolean; amount: number; splashes: number };
}

const TIMES = ['06:30', '12:00', '19:45', '23:00'] as const;
const WEATHERS = ['clear', 'rain', 'fog'] as const;

async function waitForPlayer(page: Page): Promise<void> {
  await page.waitForFunction(
    () => {
      const p = window.__HARBOR__?.probe('player') as { placing: boolean; mode: string } | undefined;
      return p !== undefined && !p.placing && p.mode === 'ground';
    },
    undefined,
    { timeout: 120_000 },
  );
}

async function setSky(page: Page, time: string, weather: string): Promise<EnvironmentProbe> {
  expect((await runCommand(page, `time ${time} 0`)).ok).toBe(true);
  expect((await runCommand(page, `weather ${weather} 0`)).ok).toBe(true);
  // A few frames: the environment map rebuilds in two stages and the look settles.
  await waitTicks(page, 20);
  return probe<EnvironmentProbe>(page, 'environment');
}

test.describe('M8 time of day, weather and lighting', () => {
  test('URL parameters pin the start time and the weather', async ({ page }) => {
    const errors = await bootGame(page, 'test=1&preset=low&time=21:30&weather=rain');
    const env = await probe<EnvironmentProbe>(page, 'environment');
    // The clock runs at one game minute per second from 21:30 while the city loads.
    expect(env.hours).toBeGreaterThan(21.45);
    expect(env.hours).toBeLessThan(23);
    expect(env.weather).toBe('rain');
    expect(env.auto).toBe(false);
    expect(env.wetness).toBe(1);
    expect(env.night).toBeGreaterThan(0.95);
    expect(env.rain.streaks).toBe(true);
    expect(env.lamps).toBeGreaterThan(100);
    expect(env.envBuilds).toBeGreaterThan(0);
    expect(env.passes[0]).toBe('RenderPass');
    expect(errors).toEqual([]);
  });

  test('four times of day in three weathers', async ({ page }) => {
    test.setTimeout(300_000);
    const errors = await bootGame(page, 'test=1&preset=low');
    await waitForPlayer(page);
    const seen = new Map<string, EnvironmentProbe>();
    for (const time of TIMES) {
      for (const weather of WEATHERS) {
        const env = await setSky(page, time, weather);
        seen.set(`${time} ${weather}`, env);
        await screenshot(page, 'M8', `${time.replace(':', '')}-${weather}`);
        const color = await page.evaluate(() => window.__HARBOR__?.canvasProbe());
        expect(color?.luminanceVariance ?? 0, `${time} ${weather} renders a picture`).toBeGreaterThan(1e-4);
        expect(env.weather).toBe(weather);
        expect(env.auto).toBe(false);
        // Weather set with 0 s applies at once, wet roads included.
        expect(env.wetness).toBe(weather === 'rain' ? 1 : 0);
        expect(env.rain.streaks).toBe(weather === 'rain');
      }
    }
    const at = (key: string): EnvironmentProbe => seen.get(key) as EnvironmentProbe;
    // Noon is day under the sun with full shadows; 23:00 is night under the moon.
    expect(at('12:00 clear').night).toBe(0);
    expect(at('12:00 clear').moonKey).toBe(false);
    expect(at('12:00 clear').keyIntensity).toBeGreaterThan(2);
    expect(at('23:00 clear').night).toBe(1);
    expect(at('23:00 clear').moonKey).toBe(true);
    expect(at('23:00 clear').exposure).toBeGreaterThan(at('12:00 clear').exposure);
    expect(at('19:45 clear').night).toBeGreaterThan(0.3);
    expect(at('06:30 clear').keyIntensity).toBeGreaterThan(0);
    for (const time of TIMES) {
      // Fog is thicker than rain haze, which is thicker than clear air; rain dims the sun.
      expect(at(`${time} fog`).fogDensity).toBeGreaterThan(at(`${time} rain`).fogDensity);
      expect(at(`${time} rain`).fogDensity).toBeGreaterThan(at(`${time} clear`).fogDensity);
    }
    expect(at('12:00 rain').keyIntensity).toBeLessThan(at('12:00 clear').keyIntensity * 0.5);
    // The environment map was rebuilt as the light changed.
    expect(at('23:00 fog').envBuilds).toBeGreaterThan(at('06:30 clear').envBuilds);
    expect(errors).toEqual([]);
  });

  test('weather blends over time and storms bring lightning', async ({ page }) => {
    const errors = await bootGame(page, 'test=1&preset=low&weather=clear&time=14:00');
    await waitForPlayer(page);
    expect((await runCommand(page, 'weather storm 20')).ok).toBe(true);
    await waitTicks(page, 240);
    const mid = await probe<EnvironmentProbe>(page, 'environment');
    expect(mid.weather).toBe('storm');
    expect(mid.blend).toBeGreaterThan(0);
    expect(mid.blend).toBeLessThan(1);
    // Rain soaks the streets gradually.
    expect(mid.wetness).toBeGreaterThan(0);
    expect(mid.wetness).toBeLessThan(1);
    // A flash is over in a moment: watch for it inside the page, frame by frame, from the strike on.
    const flash = await page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          const api = window.__HARBOR__;
          if (!api) throw new Error('test API missing');
          api.run('weather strike');
          const end = api.tick() + 60;
          let brightest = 0;
          const watch = (): void => {
            brightest = Math.max(brightest, (api.probe('environment') as EnvironmentProbe).flash);
            if (brightest > 0 || api.tick() >= end) resolve(brightest);
            else requestAnimationFrame(watch);
          };
          watch();
        }),
    );
    expect(flash).toBeGreaterThan(0);
    await screenshot(page, 'M8', 'storm-transition');
    expect(errors).toEqual([]);
  });
});
