import { expect, test, type Page } from '@playwright/test';
import { bootGame, probe, runCommand, screenshot, waitTicks } from './helpers';

interface PlayerProbe {
  x: number;
  y: number;
  z: number;
  placing: boolean;
  mode: string;
  dead: boolean;
}

interface MissionsProbe {
  available: { id: string; x: number; y: number; z: number }[];
  passed: string[];
  broken: string[];
  placeErrors: string[];
  contentErrors: string[];
}

interface MissionProbe {
  flow: string;
  state: string;
  id: string | null;
  step: string | null;
  completed: number;
  checkpoint: number;
  retries: number;
  failReason: string;
  objective: string;
  target: { x: number; y: number; z: number } | null;
  linesShown: number;
  prompt: string;
  banner: string;
  hint: string;
  actors: { id: string; present: boolean; x: number; z: number }[];
}

interface VehiclesProbe {
  list: {
    model: string;
    x: number;
    z: number;
    occupied: boolean;
    engineOn: boolean;
    gear: number;
    rpm: number;
    throttle: number;
    speed: number;
    wheelSpin: number;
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
      return p !== undefined && !p.placing && p.mode === 'ground';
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

/** Waits until the mission probe satisfies `check` (serialised into the page: self-contained). */
async function mission(
  page: Page,
  check: (m: MissionProbe) => boolean,
  timeout = 60_000,
): Promise<MissionProbe> {
  const expression = `(${check.toString()})(window.__HARBOR__.probe('mission'))`;
  await page.waitForFunction(expression, undefined, { timeout }).catch(async (error: unknown) => {
    const m = await probe<MissionProbe>(page, 'mission');
    throw new Error(
      `mission: ${check.toString()} not reached: ${JSON.stringify({ ...m, actors: m.actors.length })} (${String(error)})`,
    );
  });
  return probe<MissionProbe>(page, 'mission');
}

/**
 * Walks the player to (x, z) with the real controls: the camera is turned toward the goal
 * (camera yaw 0 looks north, positive turns left) and W is held, re-aiming every few steps.
 * Stops early once `done` holds.
 */
async function walkTo(page: Page, x: number, z: number, done: () => Promise<boolean>): Promise<void> {
  try {
    for (let i = 0; i < 160; i++) {
      if (await done()) return;
      const p = await probe<PlayerProbe>(page, 'player');
      const dx = x - p.x;
      const dz = z - p.z;
      if (Math.hypot(dx, dz) < 0.4) {
        await key(page, 'KeyW', false);
        await waitTicks(page, 10);
        continue;
      }
      const yaw = (Math.atan2(-dx, -dz) * 180) / Math.PI;
      await command(page, `camlook ${yaw.toFixed(1)} -12`);
      await key(page, 'KeyW', true);
      await waitTicks(page, Math.hypot(dx, dz) < 3 ? 4 : 12);
    }
  } finally {
    await key(page, 'KeyW', false);
  }
  expect(await done(), `walkTo (${x.toFixed(1)}, ${z.toFixed(1)})`).toBe(true);
}

test.describe('M7 — missions', () => {
  test('walk into the first mission marker and complete its first objective', async ({ page }) => {
    const errors = await bootGame(page, BOOT);
    await settle(page);
    const board = await probe<MissionsProbe>(page, 'missions');
    expect(board.contentErrors).toEqual([]);
    expect(board.placeErrors).toEqual([]);
    expect(board.broken).toEqual([]);
    const marker = board.available.find((m) => m.id === 'fresh-off-the-ferry');
    expect(marker, JSON.stringify(board.available)).toBeDefined();
    if (!marker) return;
    expect(board.available).toHaveLength(1);

    // Walk into the start marker: the mission starts by itself (no heat).
    await walkTo(
      page,
      marker.x,
      marker.z,
      async () => (await probe<MissionProbe>(page, 'mission')).flow === 'running',
    );
    let m = await probe<MissionProbe>(page, 'mission');
    expect(m.id).toBe('fresh-off-the-ferry');
    expect(m.step).toBe('meet');
    expect(m.objective).toBe('Find Dez on the corner');
    expect(m.banner).toContain('FRESH OFF THE FERRY');
    expect(m.hint).toContain('Shift');
    // Dez appears on the corner (streamed ground under him) and the waypoint leads there.
    m = await mission(page, (x) => x.actors.some((a) => a.id === 'dez' && a.present));
    expect(m.target).not.toBeNull();
    await screenshot(page, 'M7', 'mission-1-start');

    const goal = m.target as { x: number; z: number };
    await walkTo(
      page,
      goal.x,
      goal.z,
      async () => (await probe<MissionProbe>(page, 'mission')).step !== 'meet',
    );
    m = await probe<MissionProbe>(page, 'mission');
    expect(m.completed).toBeGreaterThanOrEqual(1);
    expect(m.step).toBe('hello');
    expect(m.state).toBe('running');
    // Dez starts talking: a subtitle line is on screen.
    await mission(page, (x) => x.linesShown > 0);
    await waitTicks(page, 30);
    await screenshot(page, 'M7', 'mission-1-dez');
    expect(errors).toEqual([]);
  });

  test('a failed mission retries from its checkpoint with the interact key', async ({ page }) => {
    const errors = await bootGame(page, BOOT);
    await settle(page);
    await command(page, 'mission start fresh-off-the-ferry');
    await settle(page);
    await command(page, 'mission skip');
    await command(page, 'mission skip');
    let m = await probe<MissionProbe>(page, 'mission');
    expect(m.step).toBe('take');
    expect(m.checkpoint).toBe(2);

    await command(page, 'kill');
    m = await mission(page, (x) => x.flow === 'failed');
    expect(m.failReason).toBe('You were FLATLINED.');
    expect(m.banner).toContain('MISSION FAILED');
    // After the hospital respawn the prompt offers the retry.
    m = await mission(page, (x) => x.flow === 'retry', 90_000);
    expect(m.prompt).toContain('Retry from checkpoint');
    await key(page, 'KeyF', true);
    await waitTicks(page, 3);
    await key(page, 'KeyF', false);
    m = await mission(page, (x) => x.flow === 'running' && x.retries === 1);
    expect(m.step).toBe('take');
    await settle(page);
    // Back on the corner with Dez, the car to take waiting at the kerb.
    m = await mission(page, (x) => x.actors.some((a) => a.id === 'dez' && a.present));
    const p = await probe<PlayerProbe>(page, 'player');
    const dez = m.actors.find((a) => a.id === 'dez');
    expect(dez).toBeDefined();
    if (dez) expect(Math.hypot(p.x - dez.x, p.z - dez.z)).toBeLessThan(8);
    expect(m.actors.map((a) => a.id).sort()).toEqual(['dez', 'ride']);
    // The Brakker waits at the kerb with its driver and the engine running: it idles in a forward
    // gear with every wheel still (held, it once engaged reverse against the handbrake: the engine
    // at the limiter, a rear wheel spinning).
    m = await mission(page, (x) => x.actors.some((a) => a.id === 'ride' && a.present));
    await waitTicks(page, 120);
    const ride = m.actors.find((a) => a.id === 'ride');
    const cars = await probe<VehiclesProbe>(page, 'vehicles');
    const brakker = cars.list.find(
      (v) => v.model === 'brakker' && ride !== undefined && Math.hypot(v.x - ride.x, v.z - ride.z) < 3,
    );
    expect(brakker, JSON.stringify(cars.list.slice(0, 5))).toBeDefined();
    if (brakker) {
      expect(brakker.occupied).toBe(true);
      expect(brakker.engineOn).toBe(true);
      expect(brakker.gear).toBeGreaterThan(0);
      expect(brakker.throttle).toBe(0);
      expect(brakker.rpm).toBeLessThan(800); // idle 750
      expect(brakker.wheelSpin).toBeLessThan(0.5);
      expect(brakker.speed).toBeLessThan(0.3);
    }
    await screenshot(page, 'M7', 'mission-1-retry');
    expect(errors).toEqual([]);
  });
});
