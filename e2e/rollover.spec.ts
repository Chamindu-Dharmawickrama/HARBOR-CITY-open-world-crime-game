import { expect, test, type Page } from '@playwright/test';
import { bootGame, probe, runCommand, screenshot, waitProbe, waitTicks } from './helpers';

interface VehicleProbe {
  phase: string;
  id: number | null;
  x: number;
  y: number;
  z: number;
  speedKmh: number;
  attitude: string;
  trouble: string | null;
  righting: string | null;
}

interface MissionProbe {
  step: string | null;
  state: string;
  objective: string;
  actors: { id: string; x: number; z: number; alive: boolean; aboard: string; overturned: boolean }[];
}

interface PlayerProbe {
  x: number;
  y: number;
  z: number;
  placing: boolean;
  mode: string;
  health: number;
}

interface VehiclesProbe {
  righted: { rolled: number; moved: number };
  list: { id: number; attitude: string; occupied: boolean }[];
}

const BOOT = 'test=1&preset=low';

async function command(page: Page, line: string): Promise<string> {
  const result = await runCommand(page, line);
  expect(result.ok, result.output).toBe(true);
  return result.output;
}

async function key(page: Page, code: string, down: boolean): Promise<void> {
  await page.evaluate(
    ([c, d]) => (d ? window.__HARBOR__?.input.keyDown(c) : window.__HARBOR__?.input.keyUp(c)),
    [code, down] as const,
  );
}

async function tap(page: Page, code: string): Promise<void> {
  await key(page, code, true);
  await waitTicks(page, 3);
  await key(page, code, false);
}

const vehicle = (page: Page, check: (v: VehicleProbe) => boolean, simSeconds = 20): Promise<VehicleProbe> =>
  waitProbe(page, 'vehicle', check, simSeconds);
const mission = (page: Page, check: (m: MissionProbe) => boolean, simSeconds = 30): Promise<MissionProbe> =>
  waitProbe(page, 'mission', check, simSeconds);

async function settle(page: Page): Promise<void> {
  await waitProbe<PlayerProbe>(page, 'player', (p) => !p.placing && p.mode === 'ground', 60);
  await waitTicks(page, 20);
}

/** Text of the key hint at the bottom of the screen ('' none). */
const hint = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const el = document.querySelector<HTMLElement>('.hc-vehicle-hud .hc-prompt');
    return el && !el.hidden ? (el.textContent ?? '') : '';
  });

test.describe('overturned vehicles', () => {
  test('a mission car on its roof: a key puts it back; or everybody gets out, turns it over and drives on', async ({
    page,
  }) => {
    const errors = await bootGame(page, BOOT);
    await settle(page);
    // The first drive of the first mission, with Dez in the passenger seat.
    await command(page, 'mission start fresh-off-the-ferry');
    for (let i = 0; i < 10; i++) {
      const m = await probe<MissionProbe>(page, 'mission');
      if (m.step === 'coffeeRun') break;
      await command(page, 'mission skip');
      await waitTicks(page, 30);
    }
    const start = await mission(
      page,
      (m) => m.step === 'coffeeRun' && m.actors.some((a) => a.id === 'brisa' && a.alive),
    );
    const car = start.actors.find((a) => a.id === 'brisa')!;
    await command(page, `tpplayer ${car.x - 3} ${car.z}`);
    await settle(page);
    await tap(page, 'KeyF');
    await vehicle(page, (v) => v.phase === 'driving');
    await mission(page, (m) => m.actors.some((a) => a.id === 'dez' && a.aboard !== ''));

    // On its roof: the objective and the hint say what to do, and one key does it.
    await command(page, 'flip roof');
    const over = await vehicle(page, (v) => v.trouble === 'over');
    expect(over.attitude).toBe('roof');
    await mission(page, (m) => m.objective === "Get Dez's car back onto its wheels", 2);
    await expect.poll(() => hint(page)).toBe('G  Back onto its wheels  ·  F  Get out');
    await screenshot(page, 'rollover', 'on-its-roof');
    await tap(page, 'KeyG');
    await vehicle(page, (v) => v.righting === null && v.attitude === 'wheels', 6);
    const inside = await mission(page, (m) => m.objective.startsWith('Drive along the sea'), 2);
    expect(inside.actors.find((a) => a.id === 'dez')?.aboard).not.toBe('');

    // On its side: out, both of them, onto the ground beside it.
    await waitTicks(page, 30);
    await command(page, 'flip left');
    await vehicle(page, (v) => v.trouble === 'over');
    await tap(page, 'KeyF');
    await vehicle(page, (v) => v.phase === 'foot', 6);
    const out = await mission(page, (m) => m.actors.some((a) => a.id === 'dez' && a.aboard === ''), 6);
    expect(out.state).toBe('running');
    await waitTicks(page, 40);
    const player = await probe<PlayerProbe>(page, 'player');
    expect(player.health).toBe(100);
    expect(player.mode).toBe('ground');
    const beside = await probe<MissionProbe>(page, 'mission');
    const dez = beside.actors.find((a) => a.id === 'dez')!;
    const wreck = beside.actors.find((a) => a.id === 'brisa')!;
    expect(wreck.overturned).toBe(true);
    expect(dez.alive).toBe(true);
    expect(Math.hypot(dez.x - wreck.x, dez.z - wreck.z)).toBeLessThan(7);
    expect(Math.hypot(player.x - wreck.x, player.z - wreck.z)).toBeLessThan(7);
    await expect.poll(() => hint(page)).toMatch(/^F {2}Flip .* back over$/);
    await screenshot(page, 'rollover', 'out-beside-it');

    // The same key on foot: heave it over, get in; Dez follows and the drive goes on.
    await tap(page, 'KeyF');
    await vehicle(page, (v) => v.phase === 'driving' && v.attitude === 'wheels', 20);
    await mission(page, (m) => m.actors.some((a) => a.id === 'dez' && a.aboard !== ''), 20);
    await mission(page, (m) => m.objective.startsWith('Drive along the sea'), 2);
    await key(page, 'KeyW', true);
    await vehicle(page, (v) => v.speedKmh > 25, 10);
    await key(page, 'KeyW', false);
    const total = await probe<VehiclesProbe>(page, 'vehicles');
    expect(total.righted.rolled).toBe(2);
    expect(errors).toEqual([]);
  });

  test('jammed against a wall: a key takes the car back to the road', async ({ page }) => {
    const errors = await bootGame(page, BOOT);
    await settle(page);
    await command(page, 'traffic off');
    await command(page, 'peds off');
    await command(page, 'spawncar meridian enter');
    await vehicle(page, (v) => v.phase === 'driving');
    // Into the building on the right, and the pedal kept down.
    await key(page, 'KeyW', true);
    await key(page, 'KeyD', true);
    await waitTicks(page, 60);
    await key(page, 'KeyD', false);
    const stuck = await vehicle(page, (v) => v.trouble !== null, 40);
    await key(page, 'KeyW', false);
    if (stuck.trouble === 'stuck')
      await expect.poll(() => hint(page)).toBe('G  Free the vehicle  ·  F  Get out');
    await tap(page, 'KeyG');
    await vehicle(page, (v) => v.righting === null && v.trouble === null, 6);
    const free = await probe<VehicleProbe>(page, 'vehicle');
    expect(free.attitude).toBe('wheels');
    if (stuck.trouble === 'stuck') expect(Math.hypot(free.x - stuck.x, free.z - stuck.z)).toBeGreaterThan(2);
    // The fade is over and the car drives.
    await expect(page.locator('.hc-vehicle-cover')).toBeHidden();
    await key(page, 'KeyW', true);
    await vehicle(page, (v) => v.speedKmh > 20, 10);
    await key(page, 'KeyW', false);

    expect(errors).toEqual([]);
  });

  test('a traffic driver whose car ends up on its roof climbs out', async ({ page }) => {
    const errors = await bootGame(page, BOOT);
    await settle(page);
    // The nearest car with a driver (near ones run on real physics), laid on its roof as soon as it is there.
    const id = await page.evaluate(async () => {
      const api = window.__HARBOR__!;
      const until = api.tick() + 60 * 60;
      while (api.tick() < until) {
        const { list } = api.probe('vehicles') as {
          list: { id: number; d: number; driver: string; occupied: boolean; attitude: string }[];
        };
        const car = list.find((v) => v.occupied && v.driver === 'npc' && v.d < 45);
        if (car && api.run(`flip roof #${car.id}`).ok) return car.id;
        await new Promise((r) => requestAnimationFrame(r));
      }
      return -1;
    });
    expect(id).toBeGreaterThan(0);
    const after = await page.evaluate(async (car) => {
      const api = window.__HARBOR__!;
      const until = api.tick() + 8 * 60;
      while (api.tick() < until) {
        const { list } = api.probe('vehicles') as VehiclesProbe;
        const v = list.find((x) => x.id === car);
        if (!v) return 'gone';
        if (!v.occupied) return v.attitude;
        await new Promise((r) => requestAnimationFrame(r));
      }
      return 'still inside';
    }, id);
    expect(after).toBe('roof');
    expect(errors).toEqual([]);
  });
});
