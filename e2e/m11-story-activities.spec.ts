import { expect, test, type Page } from '@playwright/test';
import { bootGame, probe, runCommand, screenshot, waitTicks } from './helpers';

interface PlayerProbe {
  x: number;
  y: number;
  z: number;
  placing: boolean;
  mode: string;
}

interface MissionProbe {
  flow: string;
  state: string;
  id: string | null;
  step: string | null;
  retries: number;
  failReason: string;
  objective: string;
  prompt: string;
  banner: string;
  actors: { id: string; present: boolean; x: number; z: number }[];
}

interface ActivitiesProbe {
  session: { kind: string; level: number; count: number; earned: number; job: string } | null;
  job: string | null;
  prompt: string;
  records: Record<string, Record<string, number>>;
  stashes: {
    found: number;
    total: number;
    nearest: { index: number; x: number; y: number; z: number; d: number } | null;
  };
  races: { id: string; x: number; z: number; checkpoints: number; length: number }[];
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

/** Holds a key over a few ticks (fixed systems latch presses per tick). */
async function tap(page: Page, code: string): Promise<void> {
  await key(page, code, true);
  await waitTicks(page, 3);
  await key(page, code, false);
  await waitTicks(page, 2);
}

/** Waits until a probe satisfies `check` (serialised into the page: self-contained). */
async function until<T>(page: Page, name: string, check: (v: T) => boolean, timeout = 60_000): Promise<T> {
  const expression = `(${check.toString()})(window.__HARBOR__.probe(${JSON.stringify(name)}))`;
  await page.waitForFunction(expression, undefined, { timeout }).catch(async (error: unknown) => {
    const v = await probe<T>(page, name);
    throw new Error(
      `${name}: ${check.toString()} not reached: ${JSON.stringify(v).slice(0, 900)} (${String(error)})`,
    );
  });
  return probe<T>(page, name);
}

/** Skips mission steps until the given step is current. */
async function skipTo(page: Page, step: string): Promise<void> {
  for (let i = 0; i < 12; i++) {
    const m = await probe<MissionProbe>(page, 'mission');
    if (m.step === step) return;
    await command(page, 'mission skip');
    await waitTicks(page, 3);
  }
  expect((await probe<MissionProbe>(page, 'mission')).step).toBe(step);
}

/** Walks to (x, z) with the real controls (camera turned toward the goal, W held). */
async function walkTo(page: Page, x: number, z: number, done: () => Promise<boolean>): Promise<void> {
  try {
    for (let i = 0; i < 120; i++) {
      if (await done()) return;
      const p = await probe<PlayerProbe>(page, 'player');
      const dx = x - p.x;
      const dz = z - p.z;
      const yaw = (Math.atan2(-dx, -dz) * 180) / Math.PI;
      await command(page, `camlook ${yaw.toFixed(1)} -12`);
      await key(page, 'KeyW', true);
      await waitTicks(page, Math.hypot(dx, dz) < 3 ? 4 : 10);
    }
  } finally {
    await key(page, 'KeyW', false);
  }
  expect(await done(), `walkTo (${x.toFixed(1)}, ${z.toFixed(1)})`).toBe(true);
}

test.describe('M11 — story missions 4–10 and side activities', () => {
  // SwiftShader runs the sim at about half speed; streaming, walking and boarding take a while.
  test.describe.configure({ timeout: 300_000 });

  test('Clean Shot: the stairs take Cass onto the roof; quitting up there puts Cass back down', async ({
    page,
  }) => {
    const errors = await bootGame(page, BOOT);
    await settle(page);
    await command(page, 'mission start clean-shot');
    await until<MissionProbe>(page, 'mission', (m) => m.step === 'brief');
    await skipTo(page, 'stairs');
    await command(page, 'mission tp sniperDoor');
    await settle(page);
    // The use prompt shows at the stair door; the interact key takes the stairs.
    await until<MissionProbe>(page, 'mission', (m) => m.prompt.includes('Take the stairs to the roof'));
    await tap(page, 'KeyF');
    const up = await until<MissionProbe>(page, 'mission', (m) => m.step === 'shot');
    expect(up.objective).toContain('Fenn');
    await settle(page);
    const roof = await probe<PlayerProbe>(page, 'player');
    expect(roof.y).toBeGreaterThan(18);
    // Fenn and his detail stand on the hotel steps across the street.
    await until<MissionProbe>(page, 'mission', (m) => m.actors.filter((a) => a.present).length >= 3, 90_000);
    await command(page, 'weapon sniper');
    await waitTicks(page, 20);
    await screenshot(page, 'M11', 'clean-shot-roof');

    // Giving up on the roof: back down at the stair door, not stranded.
    await command(page, 'mission fail');
    await until<MissionProbe>(page, 'mission', (m) => m.state === 'failed');
    await command(page, 'mission quit');
    await settle(page);
    const down = await probe<PlayerProbe>(page, 'player');
    expect(down.y).toBeLessThan(roof.y - 10);
    expect(errors).toEqual([]);
  });

  test('Wheelman: retried at the bank, the crew walk to the getaway car and get in', async ({ page }) => {
    const errors = await bootGame(page, BOOT);
    await settle(page);
    await command(page, 'mission start wheelman');
    await until<MissionProbe>(page, 'mission', (m) => m.step === 'meet');
    // The wait outside the bank fails a driver who is not there: stand at the kerb first.
    await skipTo(page, 'bank');
    await command(page, 'mission tp bankCurb');
    await settle(page);
    await skipTo(page, 'pickup');
    // The checkpoint puts Cass in the getaway car at the kerb with the crew at the door.
    await command(page, 'mission fail');
    await until<MissionProbe>(page, 'mission', (m) => m.flow === 'retry', 30_000);
    await tap(page, 'KeyF');
    await until<MissionProbe>(page, 'mission', (m) => m.step === 'pickup' && m.retries === 1);
    await command(page, 'police hold on');
    // Both board for real (walk to a door, sit): the step completes on its own.
    await until<MissionProbe>(page, 'mission', (m) => m.step === 'lose', 120_000);
    await waitTicks(page, 10);
    await screenshot(page, 'M11', 'wheelman-crew-aboard');
    await command(page, 'mission quit');
    expect(errors).toEqual([]);
  });

  test('a taxi fare and a street race start with the job key; a Stash survives save and load', async ({
    page,
  }) => {
    const errors = await bootGame(page, BOOT);
    await settle(page);

    // Fare Game: in a cab the prompt offers the job; the job key starts it.
    await command(page, 'spawncar cab enter');
    await until<ActivitiesProbe>(page, 'activities', (a) => a.prompt.includes('Fare Game'));
    const before = (await probe<{ money: number }>(page, 'economy')).money;
    await tap(page, 'KeyJ');
    await until<ActivitiesProbe>(page, 'activities', (a) => a.session?.kind === 'taxi' && a.job === 'taxi-1');
    await until<MissionProbe>(page, 'mission', (m) => m.step === 'pickup' && m.objective.includes('Pick up'));
    await screenshot(page, 'M11', 'taxi-pickup');
    // At the kerb in a fresh cab (a skip would leave the cab streets away and the fare behind):
    // the pick-up completes, and the fare walks to the cab and gets in.
    await command(page, 'mission tp fareStop');
    await settle(page);
    await command(page, 'spawncar cab enter');
    await until<MissionProbe>(page, 'mission', (m) => m.step === 'drop', 120_000);
    // The ride itself is skipped; the fare pays, gets out, and the next fare follows.
    await command(page, 'mission skip');
    const shift = await until<ActivitiesProbe>(
      page,
      'activities',
      (a) => a.session?.count === 1 && a.job === 'taxi-2',
    );
    expect(shift.session?.earned).toBeGreaterThan(0);
    expect((await probe<{ money: number }>(page, 'economy')).money).toBeGreaterThan(before);
    // The job key again ends the shift.
    await tap(page, 'KeyJ');
    await until<ActivitiesProbe>(page, 'activities', (a) => a.session === null && a.job === null);
    await until<MissionProbe>(page, 'mission', (m) => m.banner.includes('SHIFT OVER'), 20_000);
    expect((await probe<ActivitiesProbe>(page, 'activities')).records['taxi']?.['bestStreak']).toBe(1);

    // A street race at its start marker: racers on the grid, then the race itself.
    const races = (await probe<ActivitiesProbe>(page, 'activities')).races;
    expect(races.length).toBe(3);
    await command(page, `activity tp ${races[0].id}`);
    await settle(page);
    await command(page, 'spawncar vireo enter');
    await until<ActivitiesProbe>(page, 'activities', (a) => a.prompt.includes('Race:'));
    await tap(page, 'KeyJ');
    // Lined up already (the spawned car stands at the start), or a skip lines up.
    const lined = await until<MissionProbe>(
      page,
      'mission',
      (m) => m.id !== null && m.id.startsWith('race-'),
    );
    if (lined.step === 'grid') {
      await waitTicks(page, 60);
      if ((await probe<MissionProbe>(page, 'mission')).step === 'grid') await command(page, 'mission skip');
    }
    await until<MissionProbe>(page, 'mission', (m) => m.step === 'race', 60_000);
    const racers = await until<MissionProbe>(
      page,
      'mission',
      (m) => m.actors.filter((a) => a.id.startsWith('racer') && a.present).length === 3,
      60_000,
    );
    const start = racers.actors.find((a) => a.id === 'racer0');
    await waitTicks(page, 240);
    const moved = (await probe<MissionProbe>(page, 'mission')).actors.find((a) => a.id === 'racer0');
    expect(Math.hypot((moved?.x ?? 0) - (start?.x ?? 0), (moved?.z ?? 0) - (start?.z ?? 0))).toBeGreaterThan(
      5,
    );
    await screenshot(page, 'M11', 'race-start');
    await command(page, 'mission skip');
    await until<MissionProbe>(page, 'mission', (m) => m.banner.includes('PLACE'), 20_000);
    await until<ActivitiesProbe>(page, 'activities', (a) => a.session === null);

    // A Stash: walk onto it; it pays and stays found across a save and a load.
    await command(page, 'stash tp 0');
    await settle(page);
    const near = (await probe<ActivitiesProbe>(page, 'activities')).stashes.nearest;
    expect(near?.index).toBe(0);
    await walkTo(page, near?.x ?? 0, near?.z ?? 0, async () => {
      return (await probe<ActivitiesProbe>(page, 'activities')).stashes.found === 1;
    });
    await screenshot(page, 'M11', 'stash-found');
    await command(page, 'save slot1');
    await command(page, 'stash find 1');
    expect((await probe<ActivitiesProbe>(page, 'activities')).stashes.found).toBe(2);
    await command(page, 'load slot1');
    await until<ActivitiesProbe>(page, 'activities', (a) => a.stashes.found === 1, 30_000);
    const loaded = await probe<ActivitiesProbe>(page, 'activities');
    expect(loaded.records['taxi']?.['bestStreak']).toBe(1);
    expect(errors).toEqual([]);
  });
});
