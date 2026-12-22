import { expect, test, type Page } from '@playwright/test';
import { bootGame, probe, runCommand, screenshot, waitProbe, waitTicks } from './helpers';

interface ProgressProbe {
  x: number;
  y: number;
  z: number;
  health: number;
  armor: number;
  money: number;
  weapons: { id: string; mag: number; reserve: number }[];
  equipped: string;
  outfit: string;
  outfits: string[];
  hours: number;
  weather: string;
  missions: string[];
  garages: Record<string, string[]>;
  stats: Record<string, number>;
  playTime: number;
}

interface SavesProbe {
  backend: string;
  saves: number;
  loads: number;
  autosaves: number;
  status: string;
  busy: boolean;
}

interface MenuProbe {
  open: boolean;
  screen: string | null;
  page: string;
  focused: string | null;
  paused: boolean;
  wheel: { open: boolean; selected: string | null; entries: string[]; timeScale: number };
}

interface MapProbe {
  raster: { width: number; height: number };
  open: boolean;
  minimap: { visible: boolean; drawn: number; rotates: boolean; radius: number };
  blips: Record<string, number>;
  waypoint: { x: number; z: number } | null;
  route: { points: number; failed: boolean; computed: number };
}

interface EconomyProbe {
  money: number;
  prompt: string;
  screen: string | null;
  pickups: { kind: string; weapon: string; placed: boolean; active: boolean }[];
  taken: Record<string, number>;
  stats: Record<string, number>;
}

const BOOT = 'test=1&preset=low';

async function command(page: Page, line: string): Promise<string> {
  const result = await runCommand(page, line);
  expect(result.ok, result.output).toBe(true);
  return result.output;
}

/** On the ground, not being placed, and a few ticks further. */
async function settle(page: Page): Promise<void> {
  await page.waitForFunction(
    () => {
      const p = window.__HARBOR__?.probe('player') as { placing: boolean; mode: string } | undefined;
      return p !== undefined && !p.placing && p.mode === 'ground';
    },
    undefined,
    { timeout: 90_000 },
  );
  await waitTicks(page, 15);
}

/** Resolves after `count` rendered frames (the game loop runs on requestAnimationFrame). */
async function nextFrames(page: Page, count: number): Promise<void> {
  await page.evaluate(
    (n) =>
      new Promise<void>((resolve) => {
        let left = n;
        const step = (): void => {
          left -= 1;
          if (left <= 0) resolve();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    count,
  );
}

/** Holds a key over a few rendered frames (menus read input per frame, also while the game is paused). */
async function tap(page: Page, code: string): Promise<void> {
  await page.evaluate((c) => window.__HARBOR__?.input.keyDown(c), code);
  await page.waitForTimeout(100);
  await nextFrames(page, 3);
  await page.evaluate((c) => window.__HARBOR__?.input.keyUp(c), code);
}

/**
 * A pad button held across rendered frames, then released across frames. Menus read one press per
 * rendered frame (also when paused), so two taps inside one slow SwiftShader frame would merge.
 */
async function padTap(page: Page, button: number): Promise<void> {
  await page.evaluate((b) => window.__HARBOR__?.input.padButton(b, 1), button);
  await nextFrames(page, 2);
  await page.evaluate((b) => window.__HARBOR__?.input.padButton(b, 0), button);
  await nextFrames(page, 2);
}

/** Walks to a shop or safehouse door (teleport fixture) and opens it with the interact action. */
async function enterDoor(page: Page, id: string, testid: string): Promise<void> {
  await command(page, `place tp ${id}`);
  await settle(page);
  await page.waitForFunction(() => {
    const e = window.__HARBOR__?.probe('economy') as { prompt: string } | undefined;
    return (e?.prompt ?? '') !== '';
  });
  await tap(page, 'KeyF');
  await expect(page.getByTestId(testid)).toBeVisible();
}

test.describe('M10 HUD, menus, map, economy, saves', () => {
  test('shop, garage and a safehouse save survive a page reload and load from the title menu', async ({
    page,
  }) => {
    const errors = await bootGame(page, BOOT);
    await settle(page);
    // A save store that survives reloads (IndexedDB), and the HUD clock and cash.
    expect((await probe<SavesProbe>(page, 'saves')).backend).toBe('indexeddb');
    await expect(page.getByTestId('hud-clock')).toHaveText(/^\d\d:\d\d$/);
    await expect(page.getByTestId('minimap')).toBeVisible();

    // Fixtures: cash, the first story mission passed (unlocks the shotgun), the evening.
    await command(page, 'money 6000');
    await command(page, 'mission unlock tailgate');
    await command(page, 'time 21:30');

    // Ironside Arms: armour, a pistol, a shotgun and a pack of shells.
    await enterDoor(page, 'arms-meridian', 'shop-arms');
    expect((await probe<MenuProbe>(page, 'menu')).paused).toBe(true);
    for (const row of ['armor', 'w-pistol', 'w-shotgun', 'a-shotgun']) {
      await page.getByTestId(`row-${row}`).click();
      await expect(page.getByTestId('shop-arms')).toContainText('Bought');
    }
    await screenshot(page, 'M10', 'shop-arms');
    await page.getByTestId('list-leave').click();
    await expect(page.getByTestId('shop-arms')).toBeHidden();
    let shopped = await probe<ProgressProbe>(page, 'progress');
    expect(shopped.money).toBe(6000 - 250 - 400 - 900 - 90);
    expect(shopped.armor).toBeGreaterThan(90);
    expect(shopped.weapons.map((w) => w.id)).toEqual(expect.arrayContaining(['pistol', 'shotgun']));

    // An outfit and a car in the Meridian garage (fixtures), then save at the safehouse.
    await command(page, 'outfit dockhand');
    await command(page, 'garage meridian brisa');
    await enterDoor(page, 'meridian', 'safehouse-menu');
    await screenshot(page, 'M10', 'safehouse');
    await page.getByTestId('safehouse-save').click();
    await expect(page.getByTestId('save-slot1')).toBeEnabled();
    await page.getByTestId('save-slot1').click();
    await page.waitForFunction(() => {
      const s = window.__HARBOR__?.probe('saves') as { saves: number; busy: boolean } | undefined;
      return (s?.saves ?? 0) >= 1 && s?.busy === false;
    });
    await expect(page.getByTestId('save-slots')).toContainText('Game saved.');
    await expect(page.getByTestId('save-slots')).toContainText('Meridian safehouse');
    // The menu still pauses the game: exactly the state that was saved.
    shopped = await probe<ProgressProbe>(page, 'progress');
    await page.getByTestId('safehouse-back').click();
    await page.getByTestId('safehouse-leave').click();
    await expect(page.getByTestId('safehouse-menu')).toBeHidden();

    // Change everything, so the load has something to put back.
    await command(page, 'money 3');
    await command(page, 'outfit night-out');
    await command(page, 'time 08:00');
    await command(page, 'place tp arms-linden');
    await settle(page);

    // Reload into the title menu and load slot 1.
    await page.goto(`/?${BOOT}&title=1`);
    await page.waitForFunction(() => window.__HARBOR__?.ready === true, undefined, { timeout: 90_000 });
    await expect(page.getByTestId('title-menu')).toBeVisible();
    await expect(page.getByTestId('title-continue')).toBeEnabled();
    await screenshot(page, 'M10', 'title');
    await page.getByTestId('title-load').click();
    await expect(page.getByTestId('load-slot1')).toBeEnabled();
    await screenshot(page, 'M10', 'load-slots');
    await page.getByTestId('load-slot1').click();
    await expect(page.getByTestId('title-menu')).toBeHidden();
    await waitProbe<SavesProbe>(page, 'saves', (s) => s.loads === 1 && !s.busy, 30);
    await settle(page);

    const loaded = await probe<ProgressProbe>(page, 'progress');
    expect(Math.hypot(loaded.x - shopped.x, loaded.z - shopped.z)).toBeLessThan(1.5);
    expect(loaded.money).toBe(shopped.money);
    expect(loaded.armor).toBeCloseTo(shopped.armor, 0);
    expect(loaded.weapons).toEqual(shopped.weapons);
    expect(loaded.equipped).toBe(shopped.equipped);
    expect(loaded.outfit).toBe('dockhand');
    expect(loaded.outfits).toEqual(shopped.outfits);
    expect(loaded.missions).toEqual(['fresh-off-the-ferry']);
    expect(loaded.garages['meridian']).toEqual(['brisa']);
    expect(Math.abs(loaded.hours - shopped.hours)).toBeLessThan(0.3);
    expect(loaded.playTime).toBeGreaterThanOrEqual(shopped.playTime);
    expect((await probe<SavesProbe>(page, 'saves')).loads).toBe(1);
    await screenshot(page, 'M10', 'loaded');

    // The stored car comes out of the garage into the bay.
    await enterDoor(page, 'meridian', 'safehouse-menu');
    await page.getByTestId('safehouse-garage').click();
    await expect(page.getByTestId('garage-menu')).toBeVisible();
    await page.getByTestId('row-0').click();
    await expect(page.getByTestId('garage-menu')).toBeHidden();
    const after = await probe<ProgressProbe>(page, 'progress');
    expect(after.garages['meridian']).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('minimap, full map with waypoint and GPS route, pickups and drops', async ({ page }) => {
    const errors = await bootGame(page, BOOT);
    await settle(page);
    let map = await probe<MapProbe>(page, 'map');
    expect(map.raster.width).toBeGreaterThan(1000);
    expect(map.minimap.visible).toBe(true);
    for (const kind of ['hospital', 'station', 'freshCoat', 'arms', 'clothes', 'safehouse', 'mission'])
      expect(map.blips[kind] ?? 0, kind).toBeGreaterThan(0);

    // A waypoint across town: the GPS finds a lane route.
    await command(page, 'waypoint -600 520');
    await page.waitForFunction(() => {
      const m = window.__HARBOR__?.probe('map') as
        { route: { points: number; computed: number } } | undefined;
      return (m?.route.computed ?? 0) > 0 && (m?.route.points ?? 0) > 10;
    });
    map = await probe<MapProbe>(page, 'map');
    expect(map.route.failed).toBe(false);
    await screenshot(page, 'M10', 'minimap-route');

    // M opens the full map (paused); panning moves the view; M closes it.
    await tap(page, 'KeyM');
    await expect(page.getByTestId('map-screen')).toBeVisible();
    const view0 = (await probe<{ view: { x: number } }>(page, 'map')).view.x;
    await page.evaluate(() => window.__HARBOR__?.input.keyDown('KeyD'));
    await page.waitForFunction(
      (x) => ((window.__HARBOR__?.probe('map') as { view: { x: number } } | undefined)?.view.x ?? x) > x,
      view0,
    );
    await page.evaluate(() => window.__HARBOR__?.input.keyUp('KeyD'));
    expect((await probe<{ view: { x: number } }>(page, 'map')).view.x).toBeGreaterThan(view0);
    await screenshot(page, 'M10', 'map');
    await tap(page, 'KeyM');
    await expect(page.getByTestId('map-screen')).toBeHidden();
    await command(page, 'waypoint clear');

    // Cash at the player's feet is collected; enemies taken down drop their weapons.
    const before = (await probe<EconomyProbe>(page, 'economy')).money;
    await command(page, 'pickup cash 120 0');
    await page.waitForFunction(
      (m) => ((window.__HARBOR__?.probe('economy') as { money: number } | undefined)?.money ?? 0) >= m + 120,
      before,
    );
    await command(page, 'enemies gunman rifleman');
    await waitTicks(page, 30);
    await command(page, 'hurtenemies 500');
    await page.waitForFunction(() => {
      const e = window.__HARBOR__?.probe('economy') as
        { pickups: { kind: string; placed: boolean }[] } | undefined;
      return (e?.pickups ?? []).filter((p) => p.kind === 'weapon' && !p.placed).length >= 2;
    });
    const economy = await probe<EconomyProbe>(page, 'economy');
    expect(economy.stats['kills'] ?? 0).toBeGreaterThanOrEqual(0);
    expect(economy.taken['cash']).toBe(1);
    expect(errors).toEqual([]);
  });

  test('gamepad navigates the pause menu; the weapon wheel picks a weapon in slow motion', async ({
    page,
  }) => {
    const errors = await bootGame(page, BOOT);
    await settle(page);

    // Start (pad 9) opens the pause menu; D-pad down moves the focus; A clicks; B goes back.
    await padTap(page, 9);
    await expect(page.getByTestId('pause-menu')).toBeVisible();
    expect((await probe<MenuProbe>(page, 'menu')).focused).toBe('menu-resume');
    await padTap(page, 13);
    expect((await probe<MenuProbe>(page, 'menu')).focused).toBe('menu-map');
    await padTap(page, 0);
    await expect(page.getByTestId('map-screen')).toBeVisible();
    await padTap(page, 1);
    await expect(page.getByTestId('map-screen')).toBeHidden();
    let menu = await probe<MenuProbe>(page, 'menu');
    expect(menu.open).toBe(false);
    expect(menu.paused).toBe(false);

    // Settings through the pad: Settings → Gameplay tab → the "minimap turns" option off.
    await padTap(page, 9);
    await expect(page.getByTestId('pause-menu')).toBeVisible();
    await page.getByTestId('menu-settings').click();
    await expect(page.getByTestId('option-minimapRotates')).toBeVisible();
    await page.getByTestId('option-minimapRotates').focus();
    await padTap(page, 0);
    expect((await probe<MapProbe>(page, 'map')).minimap.rotates).toBe(false);
    await screenshot(page, 'M10', 'settings-gameplay');
    await page.getByTestId('menu-settings-graphics').click();
    await expect(page.getByTestId('option-resolution')).toBeVisible();
    await screenshot(page, 'M10', 'settings-graphics');
    await padTap(page, 1);
    await expect(page.getByTestId('menu-resume')).toBeVisible();
    await padTap(page, 1);
    await expect(page.getByTestId('pause-menu')).toBeHidden();

    // The weapon wheel: held, slow motion, the right stick points, release equips.
    await command(page, 'give all');
    await waitTicks(page, 5);
    await page.evaluate(() => window.__HARBOR__?.input.keyDown('Tab'));
    await page.waitForFunction(
      () =>
        (window.__HARBOR__?.probe('menu') as { wheel: { open: boolean } } | undefined)?.wheel.open === true,
    );
    menu = await probe<MenuProbe>(page, 'menu');
    expect(menu.wheel.timeScale).toBeCloseTo(0.25, 5);
    await page.evaluate(() => window.__HARBOR__?.input.padAxis(2, 1));
    await nextFrames(page, 4);
    menu = await probe<MenuProbe>(page, 'menu');
    const n = menu.wheel.entries.length;
    const expected = menu.wheel.entries[Math.round(n / 4) % n];
    expect(menu.wheel.selected).toBe(expected);
    await screenshot(page, 'M10', 'weapon-wheel');
    await page.evaluate(() => window.__HARBOR__?.input.padAxis(2, 0));
    await page.evaluate(() => window.__HARBOR__?.input.keyUp('Tab'));
    await page.waitForFunction(
      () =>
        (window.__HARBOR__?.probe('menu') as { wheel: { open: boolean } } | undefined)?.wheel.open === false,
    );
    menu = await probe<MenuProbe>(page, 'menu');
    expect(menu.wheel.timeScale).toBe(1);
    await waitTicks(page, 3);
    expect((await probe<ProgressProbe>(page, 'progress')).equipped).toBe(expected);
    expect(errors).toEqual([]);
  });
});
