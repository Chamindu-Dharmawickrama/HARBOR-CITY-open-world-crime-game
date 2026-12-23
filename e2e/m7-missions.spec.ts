import { expect, test, type Page } from '@playwright/test';
import { bootGame, probe, runCommand, screenshot, waitProbe, waitTicks } from './helpers';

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

interface CutsceneProbe {
  on: boolean;
  serial: number;
  camera: string | null;
  canSkip: boolean;
  choice: { question: string; options: string[] } | null;
  choices: Record<string, string>;
  scenes: number;
  skipped: number;
  shots: number;
}

interface VehiclesProbe {
  list: {
    model: string;
    x: number;
    z: number;
    occupied: boolean;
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

/** Waits (simulated seconds) until the mission probe satisfies `check` (it runs in the page: self-contained). */
function mission(page: Page, check: (m: MissionProbe) => boolean, simSeconds = 60): Promise<MissionProbe> {
  return waitProbe(page, 'mission', check, simSeconds);
}

/** Waits (simulated seconds) until the cutscene probe satisfies `check`. */
function cutscene(page: Page, check: (c: CutsceneProbe) => boolean, simSeconds = 30): Promise<CutsceneProbe> {
  return waitProbe(page, 'cutscene', check, simSeconds);
}

/** Holds the skip key until the cutscene on screen is over. */
async function skipScene(page: Page): Promise<void> {
  await cutscene(page, (c) => c.canSkip);
  await key(page, 'Space', true);
  await cutscene(page, (c) => !c.canSkip);
  await key(page, 'Space', false);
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
  test('walk into the first mission marker, watch the arrival, skip it and meet Dez', async ({ page }) => {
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

    // Walk into the start marker: the mission starts by itself (no heat), with a cutscene.
    await walkTo(
      page,
      marker.x,
      marker.z,
      async () => (await probe<MissionProbe>(page, 'mission')).flow === 'running',
    );
    let m = await probe<MissionProbe>(page, 'mission');
    expect(m.id).toBe('fresh-off-the-ferry');
    expect(m.step).toBe('arrival');
    expect(m.banner).toContain('FRESH OFF THE FERRY');
    // The film: bars, a camera of its own, a spoken line, and the player cannot walk out of it.
    await cutscene(page, (c) => c.on && c.camera === 'frame');
    await mission(page, (x) => x.linesShown > 0);
    await expect(page.locator('.hc-cutscene')).toHaveCount(1);
    await expect(page.getByTestId('cut-skip')).toContainText('Space');
    const before = await probe<PlayerProbe>(page, 'player');
    await key(page, 'KeyW', true);
    await waitTicks(page, 40);
    await key(page, 'KeyW', false);
    const after = await probe<PlayerProbe>(page, 'player');
    expect(Math.hypot(after.x - before.x, after.z - before.z)).toBeLessThan(0.05);
    await screenshot(page, 'M7', 'mission-1-arrival');

    await skipScene(page);
    m = await mission(page, (x) => x.step === 'meet');
    expect(m.objective).toBe('Walk along the quay to Dez');
    expect(m.hint).toContain('Shift');
    await expect(page.locator('.hc-cutscene')).toHaveCount(0);
    // Dez waits down the quay (streamed ground under him) and the waypoint leads there.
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
    expect(m.step).toBe('reunion');
    expect(m.state).toBe('running');
    // They talk face to face: the camera has both, then cuts between them.
    const first = await cutscene(page, (c) => c.camera === 'two');
    await screenshot(page, 'M7', 'mission-1-dez');
    await cutscene(page, (c) => c.camera === 'over', 40);
    expect((await probe<CutsceneProbe>(page, 'cutscene')).serial).toBeGreaterThan(first.serial);
    expect(errors).toEqual([]);
  });

  test('beating Brack leaves the player a choice, and the story remembers it', async ({ page }) => {
    const errors = await bootGame(page, BOOT);
    await settle(page);
    await command(page, 'mission start fresh-off-the-ferry');
    await settle(page);
    // Ahead to the fight on the quiet quay (each skip leaves the story as if the step was played).
    for (let i = 0; i < 20 && (await probe<MissionProbe>(page, 'mission')).step !== 'boss'; i++)
      await command(page, 'mission skip');
    let m = await mission(
      page,
      (x) => x.step === 'boss' && x.actors.some((a) => a.id === 'brackFoe' && a.present),
    );
    expect(m.objective).toBe('Take down Mr. Brack');
    // Beaten, he gives up on his feet: hands in the air, not dead.
    await command(page, 'god');
    await command(page, 'mission skip');
    await mission(page, (x) => x.step === 'verdict');
    const c = await cutscene(page, (x) => x.choice !== null);
    expect(c.on).toBe(true);
    expect(c.canSkip).toBe(false);
    expect(c.choice?.options).toEqual(['Let him walk', 'Put him in the trunk']);
    await expect(page.getByTestId('mission-choice-card')).toHaveCount(2);
    await waitTicks(page, 60);
    await screenshot(page, 'M7', 'mission-1-choice');
    await key(page, 'Digit2', true);
    await cutscene(page, (x) => x.choice === null);
    await key(page, 'Digit2', false);
    expect((await probe<CutsceneProbe>(page, 'cutscene')).choices).toEqual({ verdict: 'trunk' });
    await expect(page.getByTestId('mission-choice')).toBeHidden();
    await skipScene(page);
    m = await mission(page, (x) => x.step === 'backIn');
    expect(m.objective).toBe("Get back in Brack's car");
    expect(errors).toEqual([]);
  });

  test('a failed mission retries from its checkpoint with the interact key', async ({ page }) => {
    const errors = await bootGame(page, BOOT);
    await settle(page);
    await command(page, 'mission start fresh-off-the-ferry');
    await settle(page);
    // Past the opening, to the step where Brack's car is to be taken.
    for (let i = 0; i < 12 && (await probe<MissionProbe>(page, 'mission')).step !== 'takeCar'; i++)
      await command(page, 'mission skip');
    let m = await probe<MissionProbe>(page, 'mission');
    expect(m.step).toBe('takeCar');
    const checkpoint = m.checkpoint;
    expect(checkpoint).toBeGreaterThan(2);

    await command(page, 'kill');
    m = await mission(page, (x) => x.flow === 'failed');
    expect(m.failReason).toBe('You were FLATLINED.');
    expect(m.banner).toContain('MISSION FAILED');
    // After the hospital respawn the prompt offers the retry (it shows a tick after the state changes).
    m = await mission(page, (x) => x.flow === 'retry' && x.prompt !== '', 90);
    expect(m.prompt).toContain('Retry from checkpoint');
    await key(page, 'KeyF', true);
    await waitTicks(page, 3);
    await key(page, 'KeyF', false);
    m = await mission(page, (x) => x.flow === 'running' && x.retries === 1);
    expect(m.step).toBe('takeCar');
    expect(m.checkpoint).toBe(checkpoint);
    await settle(page);
    // Back at the coffee cart with Dez, the car to take waiting at the kerb.
    m = await mission(page, (x) => x.actors.some((a) => a.id === 'dez' && a.present));
    const p = await probe<PlayerProbe>(page, 'player');
    const dez = m.actors.find((a) => a.id === 'dez');
    expect(dez).toBeDefined();
    if (dez) expect(Math.hypot(p.x - dez.x, p.z - dez.z)).toBeLessThan(8);
    expect(m.actors.map((a) => a.id).sort()).toEqual(['brack', 'cart', 'dez', 'ride', 'vendor']);
    // Brack's car stands empty at the kerb, on its spot and still: it is there to be taken.
    m = await mission(page, (x) => x.actors.some((a) => a.id === 'ride' && a.present));
    await waitTicks(page, 120);
    const ride = m.actors.find((a) => a.id === 'ride');
    const cars = await probe<VehiclesProbe>(page, 'vehicles');
    // The one standing on the actor's spot: traffic may drive another Brakker past, 2 m away.
    const offSpot = (v: { x: number; z: number }): number =>
      ride ? Math.hypot(v.x - ride.x, v.z - ride.z) : Infinity;
    const brakker = cars.list
      .filter((v) => v.model === 'brakker' && offSpot(v) < 3)
      .sort((a, b) => offSpot(a) - offSpot(b))[0];
    expect(brakker, JSON.stringify(cars.list.slice(0, 5))).toBeDefined();
    if (brakker) {
      expect(brakker.occupied).toBe(false);
      expect(brakker.throttle).toBe(0);
      expect(brakker.wheelSpin).toBeLessThan(0.5);
      expect(brakker.speed).toBeLessThan(0.3);
    }
    await screenshot(page, 'M7', 'mission-1-retry');
    expect(errors).toEqual([]);
  });
});
