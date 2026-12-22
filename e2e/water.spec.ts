import { expect, test, type Page } from '@playwright/test';
import { bootGame, probe, runCommand, screenshot, waitTicks } from './helpers';

interface WaterProbe {
  player: {
    breath: number;
    headUnderwater: boolean;
    seatSubmerged: boolean;
    seated: boolean;
    swimming: boolean;
    dead: boolean;
    cause: string;
    y: number;
  };
  vehicle: {
    y: number;
    submerged: number;
    flooded: number;
    cabinUnder: number;
    drowned: boolean;
    engineOn: boolean;
    entries: number;
  } | null;
  phase: string;
}

interface EnvironmentProbe {
  underwater: { on: boolean; depth: number; extinction: number; seabed: boolean };
}

async function command(page: Page, line: string): Promise<string> {
  const result = await runCommand(page, line);
  expect(result.ok, result.output).toBe(true);
  return result.output;
}

async function placed(page: Page): Promise<void> {
  await page.waitForFunction(
    () => {
      const p = window.__HARBOR__?.probe('player') as { placing: boolean } | undefined;
      return p !== undefined && !p.placing;
    },
    undefined,
    { timeout: 90_000 },
  );
}

test.describe('Water — sinking cars, drowning, under the surface', () => {
  test.describe.configure({ timeout: 300_000 });

  test('a car driven into the harbour floats, floods and sinks; the driver drowns in the seat', async ({
    page,
  }) => {
    const errors = await bootGame(page, 'test=1&preset=low&time=12:00&weather=clear');
    await placed(page);
    const out = await command(page, 'dunk meridian 4');
    expect(out).toContain('into the water');

    // It hits the water (one splash) and floats for a while with the driver's head above it.
    await page.waitForFunction(
      () => {
        const w = window.__HARBOR__?.probe('water') as WaterProbe | undefined;
        return (w?.vehicle?.submerged ?? 0) > 0.1;
      },
      undefined,
      { timeout: 60_000 },
    );
    await waitTicks(page, 120);
    const floating = await probe<WaterProbe>(page, 'water');
    expect(floating.vehicle?.entries).toBe(1);
    expect(floating.player.seated).toBe(true);
    expect(floating.player.headUnderwater).toBe(false);
    expect(floating.player.dead).toBe(false);
    await screenshot(page, 'Water', 'floating');

    // The cabin goes under with the driver still inside: the breath runs out in the seat. Both
    // moments are noted inside the page: the screenshot between them can take longer than the breath.
    await page.evaluate(() => {
      const w = window as unknown as { __drowning: { under: number; died: number } };
      w.__drowning = { under: -1, died: -1 };
      const watch = (): void => {
        const player = (window.__HARBOR__?.probe('water') as WaterProbe | undefined)?.player;
        const tick = window.__HARBOR__?.tick() ?? 0;
        if (w.__drowning.under < 0 && player?.seatSubmerged) w.__drowning.under = tick;
        if (player?.dead) w.__drowning.died = tick;
        else requestAnimationFrame(watch);
      };
      watch();
    });
    await page.waitForFunction(
      () => (window.__HARBOR__?.probe('water') as WaterProbe | undefined)?.player.seatSubmerged === true,
      undefined,
      { timeout: 120_000 },
    );
    await screenshot(page, 'Water', 'cabin-under');
    await page.waitForFunction(
      () => (window.__HARBOR__?.probe('water') as WaterProbe | undefined)?.player.dead === true,
      undefined,
      { timeout: 60_000 },
    );
    const { under, died } = await page.evaluate(
      () => (window as unknown as { __drowning: { under: number; died: number } }).__drowning,
    );
    expect(under).toBeGreaterThan(0);
    const dead = await probe<WaterProbe>(page, 'water');
    expect(dead.player.cause).toBe('drowned');
    expect(dead.player.seated).toBe(true);
    // 2–3 s of sim time (60 ticks a second) from the head going under.
    const seconds = (died - under) / 60;
    expect(seconds).toBeGreaterThan(1.8);
    expect(seconds).toBeLessThan(3.2);
    expect(dead.vehicle?.drowned).toBe(true);
    expect(dead.vehicle?.engineOn).toBe(false);

    // The chase camera has followed the car under: water fog, no sky, the bed.
    const env = await probe<EnvironmentProbe>(page, 'environment');
    if (env.underwater.on) await screenshot(page, 'Water', 'drowned-chase');

    // The wreck comes to rest on the harbour bed, not sinking for ever.
    await page.waitForFunction(
      () => {
        const w = window.__HARBOR__?.probe('water') as WaterProbe | undefined;
        return w?.vehicle === null || (w?.vehicle?.y ?? 0) < -9;
      },
      undefined,
      { timeout: 120_000 },
    );
    expect(errors).toEqual([]);
  });

  test('under the surface the city is hidden in murky water', async ({ page }) => {
    const errors = await bootGame(page, 'test=1&preset=low&time=12:00&weather=clear');
    await placed(page);
    // God mode: the driver rides the car down to the bed (the chase camera follows it under).
    await command(page, 'god on');
    await command(page, 'dunk meridian 0');
    await page.waitForFunction(
      () => ((window.__HARBOR__?.probe('water') as WaterProbe | undefined)?.vehicle?.y ?? 0) < -9.5,
      undefined,
      { timeout: 180_000 },
    );
    await waitTicks(page, 90);
    const chase = await probe<EnvironmentProbe>(page, 'environment');
    expect(chase.underwater.on).toBe(true);
    await screenshot(page, 'Water', 'on-the-bed-chase');
    const at = await probe<{ x: number; y: number; z: number }>(page, 'vehicle');
    await command(page, 'fly on');
    // Behind it to the south (yaw 0 looks north, −Z), a little above.
    await command(page, `goto ${at.x.toFixed(1)} -6.5 ${(at.z + 7).toFixed(1)} 0 -22`);
    await waitTicks(page, 30);
    const env = await probe<EnvironmentProbe>(page, 'environment');
    expect(env.underwater.on).toBe(true);
    expect(env.underwater.seabed).toBe(true);
    expect(env.underwater.extinction).toBeGreaterThan(0.08);
    await screenshot(page, 'Water', 'underwater-wreck');
    // Looking up at the surface: Snell's window.
    await command(page, `goto ${(at.x + 9).toFixed(1)} -4 ${at.z.toFixed(1)} 90 70`);
    await waitTicks(page, 20);
    await screenshot(page, 'Water', 'underwater-surface');
    // Toward the city: it must fade into the water, not stand clear.
    await command(page, `goto ${(at.x + 9).toFixed(1)} -3 ${at.z.toFixed(1)} 270 5`);
    await waitTicks(page, 20);
    await screenshot(page, 'Water', 'underwater-horizontal');
    // And back above the surface: the normal city look.
    await command(page, `goto ${(at.x + 9).toFixed(1)} 6 ${at.z.toFixed(1)} 270 -10`);
    await waitTicks(page, 20);
    const above = await probe<EnvironmentProbe>(page, 'environment');
    expect(above.underwater.on).toBe(false);
    expect(above.underwater.seabed).toBe(false);
    await screenshot(page, 'Water', 'above');
    expect(errors).toEqual([]);
  });
});
