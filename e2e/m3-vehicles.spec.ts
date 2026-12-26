import { expect, test, type Page } from '@playwright/test';
import { bootGame, probe, runCommand, screenshot, waitProbe, waitTicks } from './helpers';

interface VehicleProbe {
  phase: string;
  id: number | null;
  model?: string;
  kind?: string;
  speedKmh?: number;
  gear?: number;
  engineOn?: boolean;
  engineHealth?: number;
  onFire?: boolean;
  wrecked?: boolean;
  glass?: string;
  dented?: boolean;
  chase: string;
  hotwire: number;
  entries: number;
}

interface VehiclesProbe {
  count: number;
  parked: number;
  npcs: number;
  fleeing: number;
  explosions: number;
  list: {
    id: number;
    model: string;
    d: number;
    driver: string;
    wrecked: boolean;
    locked: boolean;
    occupied: boolean;
  }[];
}

const BOOT = 'test=1&preset=low';

async function command(page: Page, line: string): Promise<string> {
  const result = await runCommand(page, line);
  expect(result.ok, result.output).toBe(true);
  return result.output;
}

async function settle(page: Page): Promise<void> {
  await page.waitForFunction(
    () => {
      const p = window.__HARBOR__?.probe('player') as { placing: boolean; mode: string } | undefined;
      return p !== undefined && !p.placing && (p.mode === 'ground' || p.mode === 'swim');
    },
    undefined,
    { timeout: 90_000 },
  );
  await waitTicks(page, 20);
}

async function key(page: Page, code: string, down: boolean): Promise<void> {
  await page.evaluate(
    ([c, d]) => (d ? window.__HARBOR__?.input.keyDown(c) : window.__HARBOR__?.input.keyUp(c)),
    [code, down] as const,
  );
}

async function tap(page: Page, code: string): Promise<void> {
  await key(page, code, true);
  await waitTicks(page, 2);
  await key(page, code, false);
}

async function phase(page: Page, wanted: string, timeout = 60_000): Promise<void> {
  await page.waitForFunction(
    (w) => (window.__HARBOR__?.probe('vehicle') as { phase: string }).phase === w,
    wanted,
    {
      timeout,
    },
  );
}

async function vehicleOver(page: Page, field: 'speedKmh', value: number): Promise<void> {
  await page.waitForFunction(
    ([f, v]) => ((window.__HARBOR__?.probe('vehicle') as Record<string, number>)[f as string] ?? 0) > v,
    [field, value] as const,
    { timeout: 60_000 },
  );
}

async function toPad(page: Page, spot = 'pad'): Promise<void> {
  await settle(page);
  await command(page, `tpplayer ${spot}`);
  await settle(page);
}

test.describe('M3 — vehicles', () => {
  test('parked cars line the streets near the spawn', async ({ page }) => {
    const errors = await bootGame(page, BOOT);
    await settle(page);
    await page.waitForFunction(
      () => (window.__HARBOR__?.probe('vehicles') as { parked: number }).parked >= 4,
      undefined,
      {
        timeout: 60_000,
      },
    );
    const parking = await probe<{ spots: number; lot: number; curb: number }>(page, 'parking');
    expect(parking.lot).toBeGreaterThan(100);
    expect(parking.curb).toBeGreaterThan(100);
    await command(page, 'viewcar');
    await waitTicks(page, 5);
    await screenshot(page, 'M3', 'parked');
    expect(errors).toEqual([]);
  });

  test('walk up, get in with F, drive, steer, brake and get out', async ({ page }) => {
    const errors = await bootGame(page, BOOT);
    await toPad(page);
    await command(page, 'spawncar meridian parked');
    await waitTicks(page, 30);
    await tap(page, 'KeyF');
    await phase(page, 'driving');
    let v = await probe<VehicleProbe>(page, 'vehicle');
    expect(v.model).toBe('meridian');
    expect(v.engineOn).toBe(true);
    await expect(page.getByTestId('vehicle-toast')).toContainText('Arbor Meridian');
    await key(page, 'KeyW', true);
    await vehicleOver(page, 'speedKmh', 35);
    await screenshot(page, 'M3', 'drive-chase');
    // The analog speedometer (bottom right): shown, automatic in Drive, readout on the real speed.
    const speedo = page.getByTestId('speedometer');
    await expect(speedo).not.toHaveClass(/hc-hidden/);
    await expect(speedo.locator('.hc-gear-mode')).toHaveText('D');
    // Both read in one go: at full throttle the car gains 30 km/h within a slow round trip.
    const speed = await page.evaluate(() => ({
      shown: Number(document.querySelector('[data-testid="speedometer"] .hc-speedo-value')?.textContent),
      actual: (window.__HARBOR__?.probe('vehicle') as { speedKmh: number }).speedKmh,
    }));
    expect(speed.actual).toBeGreaterThan(35);
    expect(Math.abs(speed.shown - speed.actual)).toBeLessThan(20);
    // In the bottom-right corner.
    const box = (await speedo.boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
    const view = page.viewportSize() ?? { width: 0, height: 0 };
    expect(box.x + box.width).toBeGreaterThan(view.width - 40);
    expect(box.y + box.height).toBeGreaterThan(view.height - 40);
    await speedo.screenshot({ path: 'test-results/screenshots/M3/speedometer.png' });
    await key(page, 'KeyD', true);
    await waitTicks(page, 40);
    await key(page, 'KeyD', false);
    await key(page, 'KeyW', false);
    await tap(page, 'KeyV');
    await tap(page, 'KeyV');
    await waitTicks(page, 5);
    expect((await probe<VehicleProbe>(page, 'vehicle')).chase).toBe('hood');
    await screenshot(page, 'M3', 'drive-hood');
    await tap(page, 'KeyV');
    await tap(page, 'KeyV');
    await key(page, 'KeyS', true);
    await page.waitForFunction(
      () => Math.abs((window.__HARBOR__?.probe('vehicle') as { speedKmh: number }).speedKmh ?? 99) < 2,
      undefined,
      { timeout: 60_000 },
    );
    await key(page, 'KeyS', false);
    await tap(page, 'KeyF');
    await phase(page, 'foot');
    const player = await probe<{ mode: string; health: number }>(page, 'player');
    expect(player.health).toBe(100);
    v = await probe<VehicleProbe>(page, 'vehicle');
    expect(v.id).toBeNull();
    expect(errors).toEqual([]);
  });

  test('carjack: the driver is pulled out and runs', async ({ page }) => {
    const errors = await bootGame(page, BOOT);
    await toPad(page);
    await command(page, 'spawncar cab driver');
    await waitTicks(page, 30);
    await tap(page, 'KeyF');
    await phase(page, 'jackPull');
    await screenshot(page, 'M3', 'carjack');
    await phase(page, 'driving');
    const vehicles = await probe<VehiclesProbe>(page, 'vehicles');
    expect(vehicles.fleeing).toBeGreaterThanOrEqual(1);
    expect((await probe<VehicleProbe>(page, 'vehicle')).engineOn).toBe(true);
    expect(errors).toEqual([]);
  });

  test('break into a locked car and hotwire it', async ({ page }) => {
    const errors = await bootGame(page, BOOT);
    await toPad(page);
    await command(page, 'spawncar brisa locked');
    await waitTicks(page, 30);
    await tap(page, 'KeyF');
    await phase(page, 'hotwire');
    await expect(page.getByTestId('hotwire-bar')).toBeVisible();
    const v = await probe<VehicleProbe>(page, 'vehicle');
    expect(v.glass).toBe('cracked');
    expect(v.engineOn).toBe(false);
    await screenshot(page, 'M3', 'hotwire');
    await phase(page, 'driving');
    expect((await probe<VehicleProbe>(page, 'vehicle')).engineOn).toBe(true);
    expect(errors).toEqual([]);
  });

  test('crashes dent the body, then the engine burns and explodes', async ({ page }) => {
    const errors = await bootGame(page, BOOT);
    await toPad(page, 'barrier');
    await command(page, 'spawncar meridian enter');
    await phase(page, 'driving');
    await key(page, 'KeyW', true);
    await page.waitForFunction(
      () => ((window.__HARBOR__?.probe('vehicle') as { engineHealth: number }).engineHealth ?? 1000) < 990,
      undefined,
      { timeout: 60_000 },
    );
    await key(page, 'KeyW', false);
    await waitTicks(page, 30);
    const crashed = await probe<VehicleProbe>(page, 'vehicle');
    expect(crashed.dented).toBe(true);
    await screenshot(page, 'M3', 'crash');
    // Get out, step back, set the engine alight from the console and wait for the bang.
    await tap(page, 'KeyF');
    await phase(page, 'foot');
    await command(page, 'tpplayer barrier');
    await settle(page);
    await command(page, 'vdamage 880 nearest');
    await page.waitForFunction(
      () => (window.__HARBOR__?.probe('vehicles') as { explosions: number }).explosions >= 1,
      undefined,
      { timeout: 60_000 },
    );
    await waitTicks(page, 20);
    await screenshot(page, 'M3', 'explosion');
    const vehicles = await probe<VehiclesProbe>(page, 'vehicles');
    expect(vehicles.list.some((x) => x.wrecked)).toBe(true);
    expect(errors).toEqual([]);
  });

  test('REG-V05: a hard crash leaves a wreck from near and far, without compiling a shader', async ({
    page,
  }) => {
    const errors = await bootGame(page, BOOT);
    await toPad(page, 'barrier');
    await command(page, 'spawncar meridian enter');
    await phase(page, 'driving');
    await waitTicks(page, 30);
    const programs = async (): Promise<string[]> =>
      (await probe<{ name: string; key: string }[]>(page, 'programs')).map(({ name }) => name).sort();
    const before = await programs();
    await key(page, 'KeyW', true);
    const wreck = await waitProbe<VehicleProbe & { parts: { kind: string; lost: boolean }[] }>(
      page,
      'vehicle',
      (v) => v !== null && v.parts.some((part) => part.lost),
      30,
    );
    await key(page, 'KeyW', false);
    expect(wreck.dented).toBe(true);
    const { ownShapes, looseParts } = await probe<{ ownShapes: number; looseParts: number }>(
      page,
      'vehicles',
    );
    expect(ownShapes).toBe(1);
    expect(looseParts).toBeGreaterThan(0);
    await command(page, 'viewcar 40 5 1.8');
    await waitTicks(page, 10);
    await screenshot(page, 'M3', 'wreck-near');
    await command(page, 'viewcar 90 60 5');
    await waitTicks(page, 10);
    await screenshot(page, 'M3', 'wreck-60m');
    expect(await programs()).toEqual(before);
    expect(errors).toEqual([]);
  });

  test('REG-V09: a crash hurts and dazes the driver, unless the menu says otherwise', async ({ page }) => {
    const errors = await bootGame(page, BOOT);
    await toPad(page, 'barrier');
    await command(page, 'spawncar meridian enter');
    await phase(page, 'driving');
    const health = async (): Promise<number> => (await probe<{ health: number }>(page, 'player')).health;
    const choose = async (injuries: string): Promise<void> => {
      await page.keyboard.press('Escape');
      await page.getByTestId('menu-settings').click();
      await page.getByTestId('option-crashInjuries').selectOption(injuries);
      await page.getByTestId('menu-back').click();
      await page.getByTestId('menu-resume').click();
      await expect(page.getByTestId('pause-menu')).toBeHidden();
    };
    await choose('off');
    await command(page, 'jolt 100');
    await waitTicks(page, 5);
    expect(await health()).toBe(100);
    await choose('mild');
    // Into the wall, foot down.
    await key(page, 'KeyW', true);
    await waitProbe<{ health: number }>(page, 'player', (p) => p.health < 100, 30);
    await expect(page.getByTestId('dazed')).toHaveClass(/hc-dazed-on/);
    await screenshot(page, 'M3', 'dazed');
    await key(page, 'KeyW', false);
    expect(await health()).toBeGreaterThan(40);
    await waitTicks(page, 180);
    await expect(page.getByTestId('dazed')).not.toHaveClass(/hc-dazed-on/);
    expect(errors).toEqual([]);
  });

  test('REG-V10: marks on the road, sparks along a wall, dust and furrows on grass', async ({ page }) => {
    interface Traces {
      pieces: number;
      metres: number;
      dust: number;
      soil: number;
      sparks: number;
    }
    const errors = await bootGame(page, BOOT);
    const traces = (): Promise<Traces> => probe<Traces>(page, 'traces');
    const programs = async (): Promise<string[]> =>
      (await probe<{ name: string }[]>(page, 'programs')).map(({ name }) => name).sort();
    const before = await programs();

    // Full braking from 80 km/h: both rear tyres leave their mark.
    await toPad(page);
    await command(page, 'spawncar meridian enter');
    await phase(page, 'driving');
    await waitTicks(page, 30);
    await key(page, 'KeyW', true);
    await vehicleOver(page, 'speedKmh', 80);
    await key(page, 'KeyW', false);
    const { metres } = await traces();
    await key(page, 'KeyS', true);
    await waitProbe<VehicleProbe>(page, 'vehicle', (v) => (v.speedKmh ?? 99) < 15, 10);
    await key(page, 'KeyS', false);
    expect((await traces()).metres - metres).toBeGreaterThan(20);
    await command(page, 'viewcar rear 9 4');
    await waitTicks(page, 10);
    await screenshot(page, 'M3', 'tyre-marks');
    await command(page, 'fly off');

    // Beside the crash barrier, facing along it, then steered against it.
    await toPad(page, 'barrier');
    const { x, z } = await probe<{ x: number; z: number }>(page, 'player');
    await command(page, 'camlook 180');
    await key(page, 'KeyW', true);
    await waitTicks(page, 30);
    await key(page, 'KeyW', false);
    await command(page, `tpplayer ${x + 58.2} ${z - 42}`);
    await settle(page);
    expect((await traces()).sparks).toBe(0);
    await command(page, 'spawncar meridian enter');
    await phase(page, 'driving');
    await waitTicks(page, 30);
    await key(page, 'KeyW', true);
    await vehicleOver(page, 'speedKmh', 40);
    await key(page, 'KeyA', true);
    await waitProbe<Traces>(page, 'traces', (t) => t.sparks > 30, 10);
    await screenshot(page, 'M3', 'sparks');
    await key(page, 'KeyA', false);
    await key(page, 'KeyW', false);

    // A lawn in Linden.
    await command(page, 'tpplayer 120 -596');
    await settle(page);
    await command(page, 'spawncar meridian enter');
    await phase(page, 'driving');
    await waitTicks(page, 30);
    const road = await traces();
    await key(page, 'KeyW', true);
    await vehicleOver(page, 'speedKmh', 40);
    await waitTicks(page, 60);
    const lawn = await traces();
    await screenshot(page, 'M3', 'furrows');
    await key(page, 'KeyW', false);
    expect(lawn.dust).toBeGreaterThan(road.dust);
    expect(lawn.soil).toBeGreaterThan(road.soil);
    expect(lawn.pieces).toBeGreaterThan(road.pieces);
    expect(await programs()).toEqual(before);
    expect(errors).toEqual([]);
  });

  test('REG-R07: a crash shakes the picture and the bonnet view leans, unless the menu says otherwise', async ({
    page,
  }) => {
    interface Forces {
      blows: number;
      pulses: number;
      shaken: number;
      horizon: number;
    }
    const errors = await bootGame(page, BOOT);
    await toPad(page, 'barrier');
    await command(page, 'spawncar meridian enter');
    await phase(page, 'driving');
    /** Furthest the shake turns the picture in the next simulated 1.5 s, looked at in every frame (degrees). */
    const shaken = (): Promise<number> =>
      page.evaluate(async () => {
        const api = window.__HARBOR__;
        if (!api) return -1;
        const end = api.tick() + 90;
        let most = 0;
        while (api.tick() < end) {
          most = Math.max(most, (api.probe('forces') as { shaken: number }).shaken);
          await new Promise((done) => requestAnimationFrame(done));
        }
        return most;
      });
    const forces = (): Promise<Forces> => probe<Forces>(page, 'forces');

    // Setting off moves nothing; the wall does.
    await key(page, 'KeyW', true);
    await waitTicks(page, 20);
    expect(await forces()).toMatchObject({ blows: 0, pulses: 0, shaken: 0 });
    await waitProbe<Forces>(page, 'forces', (f) => f.blows > 0, 30);
    await key(page, 'KeyW', false);
    expect((await forces()).pulses).toBeGreaterThan(0);
    await waitTicks(page, 240);
    expect((await forces()).shaken).toBe(0);
    await command(page, 'jolt 45');
    const most = await shaken();
    expect(most).toBeGreaterThan(0.4);
    expect(most).toBeLessThan(5);

    // On its side, seen from the bonnet.
    await tap(page, 'KeyV');
    await waitTicks(page, 5);
    await tap(page, 'KeyV');
    await command(page, 'flip left');
    await waitTicks(page, 60);
    expect(Math.abs((await forces()).horizon)).toBeGreaterThan(60);
    await screenshot(page, 'M3', 'bonnet-on-its-side');

    // All of it off, and a wider view.
    await page.keyboard.press('Escape');
    await page.getByTestId('menu-settings').click();
    await expect(page.getByTestId('option-cameraShake')).toHaveValue('12');
    await page.getByTestId('option-cameraShake').fill('0');
    await page.getByTestId('option-fieldOfView').fill('80');
    await page.getByTestId('option-cameraTilt').uncheck();
    await page.getByTestId('option-vibration').uncheck();
    await screenshot(page, 'M3', 'settings-camera');
    await page.getByTestId('menu-back').click();
    await page.getByTestId('menu-resume').click();
    await expect(page.getByTestId('pause-menu')).toBeHidden();
    const { pulses } = await forces();
    await command(page, 'jolt 45');
    expect(await shaken()).toBe(0);
    expect(await forces()).toMatchObject({ pulses });
    expect((await forces()).horizon).toBeCloseTo(0, 3);
    expect((await probe<{ fov: number }>(page, 'playerCamera')).fov).toBeCloseTo(80, 1);

    // Thrown off a motorbike they are no longer on it, but they have felt it.
    await toPad(page, 'barrier');
    await command(page, 'spawncar sprint enter');
    await phase(page, 'driving');
    const { blows } = await forces();
    await key(page, 'KeyW', true);
    await phase(page, 'foot');
    await key(page, 'KeyW', false);
    expect((await forces()).blows).toBeGreaterThan(blows);
    expect(errors).toEqual([]);
  });

  test('ride a motorbike and pilot a boat', async ({ page }) => {
    const errors = await bootGame(page, BOOT);
    await toPad(page);
    await command(page, 'spawncar sprint enter');
    await phase(page, 'driving');
    await key(page, 'KeyW', true);
    await vehicleOver(page, 'speedKmh', 30);
    await key(page, 'KeyA', true);
    await waitTicks(page, 30);
    await screenshot(page, 'M3', 'bike');
    await key(page, 'KeyA', false);
    await key(page, 'KeyW', false);
    expect((await probe<VehicleProbe>(page, 'vehicle')).kind).toBe('bike');

    await command(page, 'tpplayer mooring');
    await page.waitForFunction(
      () => (window.__HARBOR__?.probe('player') as { mode: string; placing: boolean }).mode === 'swim',
      undefined,
      { timeout: 60_000 },
    );
    await command(page, 'spawncar gullwing');
    await waitTicks(page, 60);
    await tap(page, 'KeyF');
    await phase(page, 'driving');
    await key(page, 'KeyW', true);
    await vehicleOver(page, 'speedKmh', 20);
    await screenshot(page, 'M3', 'boat');
    await key(page, 'KeyW', false);
    expect((await probe<VehicleProbe>(page, 'vehicle')).kind).toBe('boat');
    expect(errors).toEqual([]);
  });
});
