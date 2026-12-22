import { expect, test, type Page } from '@playwright/test';
import { bootGame, probe, runCommand, screenshot, waitTicks } from './helpers';

interface CombatProbe {
  weapon: string;
  owned: string[];
  mag: number;
  reserve: number;
  reloading: boolean;
  spread: number;
  crosshair: boolean;
  aiming: boolean;
  armed: boolean;
  stats: {
    shots: number;
    hits: number;
    headshots: number;
    kills: number;
    strikes: number;
    meleeHits: number;
    throws: number;
  };
  lastHit: { target: number; zone: string; damage: number; killed: boolean; weapon: string } | null;
  lock: number | null;
  explosions: number;
  fires: number;
  ignitions: number;
  projectiles: number;
  thrown: number;
  ragdolls: number;
  fx: {
    flashes: number;
    tracers: number;
    impacts: number;
    decals: number;
    casings: number;
    blasts: number;
  } | null;
}

interface TargetInfo {
  id: number;
  kind: string;
  faction: string;
  d: number;
  alive: boolean;
  down: boolean;
  health: number;
  state: string;
  ragdoll: boolean;
  finite: boolean;
  y: number;
  inScene: boolean;
  hipsY: number;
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
      return p !== undefined && !p.placing && p.mode === 'ground';
    },
    undefined,
    { timeout: 90_000 },
  );
  await waitTicks(page, 20);
}

async function key(page: Page, code: string, ticks = 2): Promise<void> {
  await page.evaluate((c) => window.__HARBOR__?.input.keyDown(c), code);
  await waitTicks(page, ticks);
  await page.evaluate((c) => window.__HARBOR__?.input.keyUp(c), code);
  await waitTicks(page, 1);
}

async function mouse(page: Page, button: number, down: boolean): Promise<void> {
  await page.evaluate(
    ([b, d]) => window.__HARBOR__?.input.mouseButton(b as number, d as boolean),
    [button, down],
  );
}

/** Fire once (tap the left button). */
async function click(page: Page, holdTicks = 2): Promise<void> {
  await mouse(page, 0, true);
  await waitTicks(page, holdTicks);
  await mouse(page, 0, false);
  await waitTicks(page, 2);
}

/** A clear spot: the obstacle course deck (open water around, nobody walking through). */
async function toRange(page: Page): Promise<void> {
  await command(page, 'traffic off');
  await command(page, 'peds off');
  await command(page, 'tpplayer start');
  await settle(page);
}

test.describe('M5 — combat', () => {
  test('shoot test: aim and fire hits the target; headshots multiply damage', async ({ page }) => {
    const errors = await bootGame(page, BOOT);
    await settle(page);
    await toRange(page);
    await command(page, 'give pistol 60');
    await command(page, 'dummy 1 9');
    await waitTicks(page, 30);
    // Aim (right button) and put the crosshair on the head.
    await mouse(page, 2, true);
    await waitTicks(page, 20);
    await command(page, 'aimat head');
    await waitTicks(page, 36);
    const aiming = await probe<CombatProbe>(page, 'combat');
    expect(aiming.aiming).toBe(true);
    expect(aiming.crosshair).toBe(true);
    await screenshot(page, 'M5', 'aim-pistol');
    await click(page);
    await waitTicks(page, 6);
    let c = await probe<CombatProbe>(page, 'combat');
    expect(c.stats.shots).toBe(1);
    expect(c.mag).toBe(11);
    expect(c.lastHit?.zone).toBe('head');
    // 24 × 2.5 at 9 m (no falloff before 25 m).
    expect(c.lastHit?.damage).toBeCloseTo(60, 0);
    // Body shot: base damage.
    await command(page, 'aimat torso');
    await waitTicks(page, 36);
    await click(page);
    await waitTicks(page, 6);
    c = await probe<CombatProbe>(page, 'combat');
    expect(c.stats.shots).toBe(2);
    expect(c.lastHit?.zone).toBe('torso');
    expect(c.lastHit?.damage).toBeCloseTo(24, 0);
    expect(c.lastHit?.killed).toBe(false);
    const [dummy] = await probe<TargetInfo[]>(page, 'targets').then((list) =>
      list.filter((t) => t.kind === 'npc'),
    );
    expect(dummy?.health).toBeCloseTo(100 - 60 - 24, 0);
    // A third shot kills: the body jolts and crumples on its feet, in view …
    await command(page, 'aimat torso');
    await waitTicks(page, 36);
    await click(page);
    await waitTicks(page, 4);
    c = await probe<CombatProbe>(page, 'combat');
    expect(c.lastHit?.killed).toBe(true);
    expect(c.stats.kills).toBe(1);
    expect(c.fx?.tracers ?? 0).toBeGreaterThanOrEqual(3);
    expect(c.fx?.flashes ?? 0).toBeGreaterThanOrEqual(3);
    const victim = (await probe<TargetInfo[]>(page, 'targets')).find((t) => t.kind === 'npc');
    expect(victim?.inScene).toBe(true);
    expect(['dying', 'ragdoll']).toContain(victim?.state);
    // … then falls as a ragdoll.
    await page.waitForFunction(
      () => (window.__HARBOR__?.probe('combat') as { ragdolls: number }).ragdolls === 1,
      undefined,
      { timeout: 15_000 },
    );
    await waitTicks(page, 12);
    await screenshot(page, 'M5', 'shot-ragdoll');
    await mouse(page, 2, false);
    // The ragdoll settles and freezes into a lying pose.
    await page.waitForFunction(
      () => (window.__HARBOR__?.probe('combat') as { ragdolls: number }).ragdolls === 0,
      undefined,
      { timeout: 20_000 },
    );
    const body = (await probe<TargetInfo[]>(page, 'targets')).find((t) => t.kind === 'npc');
    expect(body?.alive).toBe(false);
    expect(body?.state).toBe('dead');
    expect(body?.finite).toBe(true);
    // The body stays where it fell, drawn, lying on the ground.
    expect(body?.inScene).toBe(true);
    expect(Math.abs((body?.hipsY ?? -100) - (body?.y ?? 0))).toBeLessThan(0.6);
    expect(errors).toEqual([]);
  });

  test('all nine weapons work: melee combos, pistol, SMG, shotgun, rifle, sniper scope, grenade, molotov', async ({
    page,
  }) => {
    const errors = await bootGame(page, BOOT);
    await settle(page);
    await toRange(page);
    await command(page, 'god on');
    await command(page, 'give all');
    await command(page, 'dummy 1 1.3');
    await waitTicks(page, 30);
    // 1 → fists: a three-punch combo on the dummy right in front.
    await key(page, 'Digit1');
    await waitTicks(page, 15);
    let c = await probe<CombatProbe>(page, 'combat');
    expect(c.weapon).toBe('fists');
    for (let i = 0; i < 3; i++) await click(page, 2);
    await waitTicks(page, 50);
    c = await probe<CombatProbe>(page, 'combat');
    expect(c.stats.strikes).toBeGreaterThanOrEqual(2);
    expect(c.stats.meleeHits).toBeGreaterThanOrEqual(1);
    // 1 again → bat.
    await key(page, 'Digit1');
    await waitTicks(page, 30);
    c = await probe<CombatProbe>(page, 'combat');
    expect(c.weapon).toBe('bat');
    const meleeBefore = c.stats.meleeHits;
    await command(page, 'dummy 1 1.5');
    await waitTicks(page, 20);
    await click(page, 2);
    await waitTicks(page, 50);
    c = await probe<CombatProbe>(page, 'combat');
    expect(c.stats.meleeHits).toBeGreaterThan(meleeBefore);
    await screenshot(page, 'M5', 'melee-bat');

    // Firearms: tap or hold fire for a second each, then compare what came out.
    const fired: Record<string, number> = {};
    for (const [slot, id, hold] of [
      ['Digit2', 'pistol', false],
      ['Digit3', 'smg', true],
      ['Digit4', 'shotgun', false],
      ['Digit5', 'rifle', true],
    ] as const) {
      await key(page, slot);
      await waitTicks(page, 50);
      c = await probe<CombatProbe>(page, 'combat');
      expect(c.weapon).toBe(id);
      const before = c.stats.shots;
      const mag = c.mag;
      await mouse(page, 2, true);
      await waitTicks(page, 10);
      if (hold) {
        await mouse(page, 0, true);
        await waitTicks(page, 60);
        await mouse(page, 0, false);
      } else {
        for (let i = 0; i < 4; i++) await click(page, 3);
      }
      await waitTicks(page, 5);
      c = await probe<CombatProbe>(page, 'combat');
      fired[id] = c.stats.shots - before;
      expect(fired[id], id).toBeGreaterThan(0);
      expect(c.mag, id).toBeLessThan(mag);
      if (id === 'rifle') await screenshot(page, 'M5', 'rifle-fire');
      await mouse(page, 2, false);
    }
    // Full-auto empties faster than tapping; the pump gun cycles slowest.
    expect(fired['smg']).toBeGreaterThan(fired['pistol'] ?? 0);
    expect(fired['rifle']).toBeGreaterThan(fired['shotgun'] ?? 0);
    expect(fired['shotgun']).toBeLessThanOrEqual(2);
    // 6 → sniper: aiming looks through the scope.
    await key(page, 'Digit6');
    await waitTicks(page, 60);
    await mouse(page, 2, true);
    await waitTicks(page, 25);
    c = await probe<CombatProbe>(page, 'combat');
    expect(c.weapon).toBe('sniper');
    expect((c as CombatProbe & { scoped: boolean }).scoped).toBe(true);
    await screenshot(page, 'M5', 'sniper-scope');
    await click(page);
    await mouse(page, 2, false);
    // 7 → grenade: thrown, bounces, goes off on its fuse.
    await key(page, 'Digit7');
    await waitTicks(page, 30);
    c = await probe<CombatProbe>(page, 'combat');
    expect(c.weapon).toBe('grenade');
    await mouse(page, 2, true);
    await waitTicks(page, 20);
    await screenshot(page, 'M5', 'grenade-aim');
    await click(page);
    await mouse(page, 2, false);
    await page.waitForFunction(
      () => (window.__HARBOR__?.probe('combat') as { explosions: number }).explosions >= 1,
      undefined,
      { timeout: 20_000 },
    );
    await waitTicks(page, 4);
    await screenshot(page, 'M5', 'grenade-blast');
    // 7 again → molotov at the feet of someone 7 m away: breaks on impact and the fire spreads.
    await key(page, 'Digit7');
    await waitTicks(page, 30);
    c = await probe<CombatProbe>(page, 'combat');
    expect(c.weapon).toBe('molotov');
    await command(page, 'dummy 1 7');
    await waitTicks(page, 20);
    await command(page, 'aimat legs');
    await waitTicks(page, 30);
    await click(page);
    await page.waitForFunction(
      () => (window.__HARBOR__?.probe('combat') as { ignitions: number }).ignitions >= 1,
      undefined,
      { timeout: 20_000 },
    );
    await waitTicks(page, 60);
    c = await probe<CombatProbe>(page, 'combat');
    expect(c.fires).toBeGreaterThanOrEqual(2);
    await screenshot(page, 'M5', 'molotov-fire');
    expect(c.thrown).toBe(2);
    expect(errors).toEqual([]);
  });

  test('gamepad lock-on picks a target, a flick switches it, and the trigger hits the locked one', async ({
    page,
  }) => {
    const errors = await bootGame(page, BOOT);
    await settle(page);
    await toRange(page);
    await command(page, 'give pistol 120');
    await command(page, 'dummy 2 10');
    await waitTicks(page, 40);
    // Hold LT (pad button 6).
    await page.evaluate(() => window.__HARBOR__?.input.padButton(6, 1));
    await page.waitForFunction(
      () => (window.__HARBOR__?.probe('combat') as { lock: number | null }).lock !== null,
      undefined,
      { timeout: 10_000 },
    );
    const first = (await probe<CombatProbe>(page, 'combat')).lock;
    await waitTicks(page, 40);
    await screenshot(page, 'M5', 'lock-on');
    // Flick the right stick to the other side.
    const dummies = (await probe<TargetInfo[]>(page, 'targets')).filter((t) => t.kind === 'npc');
    expect(dummies.length).toBe(2);
    for (const dir of [1, -1]) {
      await page.evaluate((v) => window.__HARBOR__?.input.padAxis(2, v), dir * 0.95);
      await waitTicks(page, 4);
      await page.evaluate(() => window.__HARBOR__?.input.padAxis(2, 0));
      await waitTicks(page, 10);
      if ((await probe<CombatProbe>(page, 'combat')).lock !== first) break;
    }
    const second = (await probe<CombatProbe>(page, 'combat')).lock;
    expect(second).not.toBeNull();
    expect(second).not.toBe(first);
    // Let the camera settle on it, then RT (pad button 7) fires at it.
    await waitTicks(page, 45);
    await page.evaluate(() => window.__HARBOR__?.input.padButton(7, 1));
    await waitTicks(page, 3);
    await page.evaluate(() => window.__HARBOR__?.input.padButton(7, 0));
    await waitTicks(page, 6);
    const c = await probe<CombatProbe>(page, 'combat');
    expect(c.stats.shots).toBe(1);
    expect(c.lastHit?.target).toBe(second);
    await page.evaluate(() => window.__HARBOR__?.input.padButton(6, 0));
    expect(errors).toEqual([]);
  });

  test('test arena: the squad takes cover, flanks a hiding player and falls back after losses', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const errors = await bootGame(page, BOOT);
    await settle(page);
    await command(page, 'traffic off');
    await command(page, 'peds off');
    await command(page, 'god on');
    await command(page, 'give rifle 300');
    const out = await command(page, 'arena');
    expect(out).toContain('squad');
    await settle(page);
    const info = await probe<{ arena: { x: number; z: number } }>(page, 'enemies');
    const ax = info.arena.x;
    const az = info.arena.z;
    // Step out in front of the wall where the squad can see the player, and open fire.
    await command(page, `tpplayer ${(ax + 32).toFixed(2)} ${(az + 16).toFixed(2)}`);
    await settle(page);
    await screenshot(page, 'M5', 'arena-start');
    await mouse(page, 2, true);
    for (let i = 0; i < 6; i++) {
      await command(page, 'aimat torso');
      await waitTicks(page, 20);
      await click(page, 8);
    }
    await mouse(page, 2, false);
    interface EnemiesProbe {
      counters: {
        coverTaken: number;
        flanksStarted: number;
        flanksCompleted: number;
        retreats: number;
        inCover: number;
      };
      totals: { surrendered: number; killed: number };
      fighting: number;
      list: { state: string; tactic: string | null; spotted: boolean; finite: boolean }[];
    }
    const cover = await until<EnemiesProbe>(page, 'enemies', (v) => v.counters.coverTaken >= 2, 60_000);
    expect(cover.list.some((e) => e.spotted)).toBe(true);
    await screenshot(page, 'M5', 'arena-cover');
    // Hide behind the wall: a hidden target gets flanked.
    await command(page, `tpplayer ${(ax + 32).toFixed(2)} ${(az + 9.4).toFixed(2)}`);
    const flank = await until<EnemiesProbe>(page, 'enemies', (v) => v.counters.flanksCompleted >= 1, 90_000);
    expect(flank.counters.flanksStarted).toBeGreaterThanOrEqual(1);
    await screenshot(page, 'M5', 'arena-flank');
    // Heavy losses: two go down, the rest are badly hurt → they fall back (or give up).
    await command(page, 'hurtenemies 1000 2');
    await command(page, 'hurtenemies 70');
    // Deaths are counted in the next fixed step; a retreat may already have happened earlier.
    await waitTicks(page, 2);
    const after = await until<EnemiesProbe>(
      page,
      'enemies',
      (v) => v.counters.retreats >= 1 || v.totals.surrendered >= 1,
      45_000,
    );
    expect(after.totals.killed).toBeGreaterThanOrEqual(2);
    await waitTicks(page, 120);
    await screenshot(page, 'M5', 'arena-retreat');
    const final = await probe<EnemiesProbe>(page, 'enemies');
    expect(final.list.every((e) => e.finite)).toBe(true);
    expect(errors).toEqual([]);
  });

  test('cover: snap to a low wall, crouch, slide along it, stand to aim over it, leave; high walls too', async ({
    page,
  }) => {
    interface CoverProbe {
      x: number;
      z: number;
      crouched: boolean;
      cover: string | null;
      coverReached: boolean;
    }
    const errors = await bootGame(page, BOOT);
    await settle(page);
    await toRange(page);
    await command(page, 'give pistol 60');
    await command(page, 'tpplayer wall12');
    await settle(page);
    await key(page, 'KeyQ');
    await waitTicks(page, 60);
    const inCover = await probe<CoverProbe>(page, 'player');
    expect(inCover.cover).toBe('low');
    expect(inCover.coverReached).toBe(true);
    expect(inCover.crouched).toBe(true);
    await screenshot(page, 'M5', 'cover-low');
    // Slide along the wall.
    await page.evaluate(() => window.__HARBOR__?.input.keyDown('KeyD'));
    await waitTicks(page, 45);
    await page.evaluate(() => window.__HARBOR__?.input.keyUp('KeyD'));
    await waitTicks(page, 10);
    const slid = await probe<CoverProbe>(page, 'player');
    expect(slid.cover).toBe('low');
    expect(Math.abs(slid.x - inCover.x)).toBeGreaterThan(0.5);
    expect(Math.abs(slid.z - inCover.z)).toBeLessThan(0.2);
    // Aiming stands up to shoot over it.
    await mouse(page, 2, true);
    await waitTicks(page, 20);
    expect((await probe<CoverProbe>(page, 'player')).crouched).toBe(false);
    await screenshot(page, 'M5', 'cover-aim');
    await mouse(page, 2, false);
    await waitTicks(page, 10);
    await key(page, 'KeyQ');
    await waitTicks(page, 10);
    expect((await probe<CoverProbe>(page, 'player')).cover).toBeNull();
    // A wall taller than the player is high cover.
    await command(page, 'tpplayer wall26');
    await settle(page);
    await key(page, 'KeyQ');
    await waitTicks(page, 60);
    const high = await probe<CoverProbe>(page, 'player');
    expect(high.cover).toBe('high');
    expect(high.crouched).toBe(false);
    expect(errors).toEqual([]);
  });

  test('the player falls as a ragdoll when killed and respawns', async ({ page }) => {
    const errors = await bootGame(page, BOOT);
    await settle(page);
    await toRange(page);
    await command(page, 'kill');
    await waitTicks(page, 3);
    const down = await probe<{ playerDown: string }>(page, 'combat');
    expect(['ragdoll', 'down']).toContain(down.playerDown);
    await waitTicks(page, 30);
    await screenshot(page, 'M5', 'player-ragdoll');
    await page.waitForFunction(
      () => (window.__HARBOR__?.probe('player') as { dead: boolean }).dead === false,
      undefined,
      { timeout: 20_000 },
    );
    await settle(page);
    expect((await probe<{ playerDown: string }>(page, 'combat')).playerDown).toBe('none');
    expect(errors).toEqual([]);
  });
});

/** Polls a probe (every ~10 ticks) until the predicate holds; returns the last value. */
async function until<T>(
  page: Page,
  name: string,
  check: (value: T) => boolean,
  timeout = 90_000,
): Promise<T> {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await probe<T>(page, name);
    if (check(value)) return value;
    if (Date.now() > deadline) throw new Error(`probe ${name} never satisfied: ${JSON.stringify(value)}`);
    await waitTicks(page, 10);
  }
}
