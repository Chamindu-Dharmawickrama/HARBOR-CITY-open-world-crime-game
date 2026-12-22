import { expect, test, type Page } from '@playwright/test';
import { bootGame, probe, runCommand, screenshot, waitProbe, waitTicks } from './helpers';

interface PoliceProbe {
  level: number;
  heat: number;
  seen: boolean;
  evading: boolean;
  searchRadius: number;
  response: { pursuit: boolean; roadblocks: number; spikes: boolean; sniper: boolean; engagement: string };
  units: {
    cruisers: number;
    swat: number;
    armored: number;
    officers: number;
    helicopters: number;
    roadblocks: number;
    strips: number;
  };
  arrest: number;
  totals: { bursts: number; roadblocks: number; deployments: number };
  heli: { sees: boolean; tracking: boolean; beamError: number; beamToPlayer: number } | null;
  money: number;
  cuffed: boolean;
  witnesses: {
    pending: { crime: string; kind: string; timer: number }[];
    totals: {
      checked: number;
      police: number;
      calls: number;
      reports: number;
      stopped: number;
      unseen: number;
    };
  };
  resprays: number;
  message: string;
}

interface PlayerProbe {
  x: number;
  z: number;
  health: number;
  armor: number;
  dead: boolean;
  deaths: number;
  placing: boolean;
  mode: string;
}

interface ServiceRow {
  kind: string;
  name: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
}

interface VehicleProbe {
  phase: string;
  id: number | null;
  x: number;
  z: number;
  speedKmh: number;
  colour: number;
  flats: number;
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

async function mouse(page: Page, button: number, down: boolean): Promise<void> {
  await page.evaluate(
    ([b, d]) => window.__HARBOR__?.input.mouseButton(b as number, d as boolean),
    [button, down],
  );
}

/** Waits (simulated seconds) until the police probe satisfies `check` (it runs in the page: self-contained). */
function police(page: Page, check: (p: PoliceProbe) => boolean, simSeconds = 60): Promise<PoliceProbe> {
  return waitProbe(page, 'police', check, simSeconds);
}

/** Fires the pistol into the air, 90° away from where the player faced (until a shot goes off). */
async function shootIntoTheAir(page: Page): Promise<void> {
  const cam = await probe<{ yaw: number }>(page, 'playerCamera');
  await command(page, `camlook ${((cam.yaw * 180) / Math.PI + 90).toFixed(1)} 35`);
  const before = (await probe<{ stats: { shots: number } }>(page, 'combat')).stats.shots;
  await mouse(page, 2, true);
  await waitTicks(page, 30);
  for (let attempt = 0; attempt < 5; attempt++) {
    await mouse(page, 0, true);
    await waitTicks(page, 4);
    await mouse(page, 0, false);
    await waitTicks(page, 12);
    if ((await probe<{ stats: { shots: number } }>(page, 'combat')).stats.shots > before) break;
  }
  await mouse(page, 2, false);
  expect((await probe<{ stats: { shots: number } }>(page, 'combat')).stats.shots).toBeGreaterThan(before);
}

/**
 * Kills witness `id` in the frame its call to the police starts and returns what kind of witness it
 * was ('none' if nobody called within 20 simulated seconds). Started before the crime and run in the
 * page: a call takes a few seconds, which slow round trips from the test could miss.
 */
function stopNextCall(page: Page, id: string): Promise<string> {
  return page.evaluate(
    (witness) =>
      new Promise<string>((resolve) => {
        const api = window.__HARBOR__;
        if (!api) throw new Error('test API missing');
        const end = api.tick() + 20 * 60;
        const poll = (): void => {
          const [call] = (api.probe('police') as PoliceProbe).witnesses.pending;
          if (call) {
            api.run(`hurt 400 ${witness}`);
            resolve(call.kind);
          } else if (api.tick() > end) resolve('none');
          else requestAnimationFrame(poll);
        };
        poll();
      }),
    id,
  );
}

interface Creep {
  /** The place driven toward (stop `within` this many metres) or backed away from (until `beyond`). */
  x: number;
  z: number;
  within?: number;
  beyond?: number;
  /** The police keep spotting the player all the way. */
  watched: boolean;
}

/**
 * Creeps the vehicle forward (or back) at walking pace, stops it on the handbrake and returns the
 * police messages shown on the way. It drives in the page, frame by frame: a sighting lasts under a
 * second and a message a few, less than a slow machine needs for one round trip from the test.
 */
function creep(page: Page, drive: Creep): Promise<string[]> {
  return page.evaluate(
    ({ x, z, within, beyond, watched }) =>
      new Promise<string[]>((resolve) => {
        const api = window.__HARBOR__;
        if (!api) throw new Error('test API missing');
        const pedal = beyond === undefined ? 'KeyW' : 'KeyS';
        const topSpeed = beyond === undefined ? 12 : 9;
        const end = api.tick() + 20 * 60;
        const messages = new Set<string>();
        let pressed = false;
        let stopped = 0;
        const frame = (): void => {
          if (watched) api.run('heat 2');
          messages.add((api.probe('police') as PoliceProbe).message);
          const v = api.probe('vehicle') as VehicleProbe;
          const d = Math.hypot(v.x - x, v.z - z);
          if (stopped === 0) {
            const there = (within !== undefined && d < within) || (beyond !== undefined && d > beyond);
            const press = !there && api.tick() < end && Math.abs(v.speedKmh) <= topSpeed;
            if (press !== pressed) {
              pressed = press;
              if (press) api.input.keyDown(pedal);
              else api.input.keyUp(pedal);
            }
            if (there || api.tick() >= end) {
              api.input.keyDown('Space');
              stopped = api.tick() + 40;
            }
          } else if (api.tick() >= stopped) {
            api.input.keyUp('Space');
            resolve([...messages]);
            return;
          }
          requestAnimationFrame(frame);
        };
        frame();
      }),
    drive,
  );
}

test.describe('M6 — heat and police', () => {
  test.describe.configure({ timeout: 300_000 });

  test('unwitnessed crimes add no heat; a witness calls it in unless stopped first', async ({ page }) => {
    const errors = await bootGame(page, BOOT);
    await settle(page);
    await command(page, 'traffic off');
    await command(page, 'peds off');
    await command(page, 'tpplayer start');
    await settle(page);
    await command(page, 'give pistol 60');
    // Nobody around on the course deck: shots fired, no heat.
    await shootIntoTheAir(page);
    await waitTicks(page, 30);
    let p = await probe<PoliceProbe>(page, 'police');
    expect(p.level).toBe(0);
    expect(p.witnesses.totals.unseen).toBeGreaterThan(0);
    // A witness who is stopped (killed) before the call goes through reports nothing.
    const first = (await command(page, 'dummy 1 10')).match(/\d+/)?.[0] ?? '';
    await waitTicks(page, 20);
    await waitTicks(page, 100);
    const interrupted = stopNextCall(page, first);
    await shootIntoTheAir(page);
    expect(await interrupted).toBe('civilian');
    await police(page, (p) => p.witnesses.totals.stopped > 0, 10);
    await waitTicks(page, 600);
    p = await probe<PoliceProbe>(page, 'police');
    expect(p.level).toBe(0);
    // A second witness, left alone, gets through: heat.
    await command(page, 'dummy 1 10');
    await waitTicks(page, 100);
    const calls = p.witnesses.totals.calls;
    await shootIntoTheAir(page);
    p = await police(page, (p) => p.level >= 1, 20);
    expect(p.witnesses.totals.calls).toBeGreaterThan(calls);
    expect(p.witnesses.totals.reports).toBeGreaterThan(0);
    expect(p.seen).toBe(false);
    await screenshot(page, 'M6', 'witness-reported');
    expect(errors).toEqual([]);
  });

  test('each level sends its units; the helicopter searchlight tracks the player', async ({ page }) => {
    const errors = await bootGame(page, BOOT);
    await settle(page);
    await command(page, 'traffic off');
    await command(page, 'peds off');
    await command(page, 'god on');
    await command(page, 'time 22:00 0');
    await command(page, 'heat 1');
    let p = await police(page, (p) => p.units.cruisers >= 1 && p.units.officers >= 1, 90);
    expect(p.response.engagement).toBe('arrest');
    await command(page, 'heat 2');
    p = await police(page, (p) => p.level === 2 && p.response.pursuit);
    expect(p.response.pursuit).toBe(true);
    await command(page, 'heat 3');
    p = await police(page, (p) => p.level === 3 && p.response.roadblocks > 0);
    expect(p.response.roadblocks).toBeGreaterThan(0);
    expect(p.response.spikes).toBe(true);
    await command(page, 'heat 4');
    await police(page, (p) => p.units.swat >= 1 && p.units.helicopters >= 1, 90);
    // The helicopter arrives and its beam settles on the player.
    p = await police(page, (p) => p.heli !== null && p.heli.sees && p.heli.beamToPlayer < 5, 90);
    expect(p.heli?.tracking).toBe(true);
    await screenshot(page, 'M6', 'helicopter-searchlight');
    await command(page, 'heat 5');
    p = await police(page, (p) => p.units.helicopters >= 2, 90);
    expect(p.response.sniper).toBe(true);
    await command(page, 'heat 6');
    await police(page, (p) => p.units.armored >= 1, 90);
    await screenshot(page, 'M6', 'level-6');
    expect(errors).toEqual([]);
  });

  test('a roadblock spike strip deflates the tyres of a car driving over it', async ({ page }) => {
    const errors = await bootGame(page, BOOT);
    await settle(page);
    await command(page, 'traffic off');
    await command(page, 'peds off');
    await command(page, 'police hold on');
    await command(page, 'spawncar meridian enter');
    await waitProbe<VehicleProbe>(page, 'vehicle', (v) => v.phase === 'driving', 30);
    await waitTicks(page, 30);
    const out = await command(page, 'roadblock 55');
    expect(out).toContain('strip yes');
    await waitTicks(page, 20);
    let p = await probe<PoliceProbe>(page, 'police');
    expect(p.units.roadblocks).toBe(1);
    expect(p.units.strips).toBe(1);
    await screenshot(page, 'M6', 'roadblock');
    await key(page, 'KeyW', true);
    await waitProbe<VehicleProbe>(page, 'vehicle', (v) => (v.flats ?? 0) >= 2, 40);
    await key(page, 'KeyW', false);
    await key(page, 'Space', true);
    await waitTicks(page, 60);
    await key(page, 'Space', false);
    const v = await probe<VehicleProbe>(page, 'vehicle');
    expect(v.flats).toBeGreaterThanOrEqual(2);
    p = await probe<PoliceProbe>(page, 'police');
    expect(p.totals.bursts).toBeGreaterThanOrEqual(2);
    expect(errors).toEqual([]);
  });

  test('CUFFED: officers arrest a player who stands still at low heat — fine, weapons gone, station', async ({
    page,
  }) => {
    const errors = await bootGame(page, BOOT);
    await settle(page);
    await command(page, 'traffic off');
    await command(page, 'peds off');
    await command(page, 'give pistol 30');
    await command(page, 'weapon fists');
    const before = await probe<PoliceProbe>(page, 'police');
    await command(page, 'heat 1');
    // Officers close in under arrest orders; the player does not move.
    await waitProbe<{ text: string }>(page, 'status', (s) => s.text === 'CUFFED', 150);
    await screenshot(page, 'M6', 'cuffed');
    let p = await probe<PoliceProbe>(page, 'police');
    expect(p.cuffed).toBe(true);
    expect(p.level).toBe(0);
    // Released at a station: fined, weapons confiscated.
    p = await police(page, (p) => !p.cuffed, 20);
    await settle(page);
    expect(p.money).toBe(before.money - 150);
    const combat = await probe<{ owned: string[] }>(page, 'combat');
    expect(combat.owned).toEqual(['fists']);
    const me = await probe<PlayerProbe>(page, 'player');
    const services = await probe<ServiceRow[]>(page, 'services');
    const station = Math.min(
      ...services.filter((s) => s.kind === 'station').map((s) => Math.hypot(s.x - me.x, s.z - me.z)),
    );
    expect(station).toBeLessThan(4);
    expect(errors).toEqual([]);
  });

  test('FLATLINED: hospital respawn, a medical bill and no armour', async ({ page }) => {
    const errors = await bootGame(page, BOOT);
    await settle(page);
    await command(page, 'armor 60');
    const before = await probe<PoliceProbe>(page, 'police');
    await command(page, 'kill');
    await waitProbe<PlayerProbe>(page, 'player', (p) => p.deaths === 1 && !p.dead && !p.placing, 30);
    await settle(page);
    const me = await probe<PlayerProbe>(page, 'player');
    expect(me.health).toBe(100);
    expect(me.armor).toBe(0);
    const p = await probe<PoliceProbe>(page, 'police');
    expect(p.money).toBe(before.money - 250);
    const services = await probe<ServiceRow[]>(page, 'services');
    const hospital = Math.min(
      ...services.filter((s) => s.kind === 'hospital').map((s) => Math.hypot(s.x - me.x, s.z - me.z)),
    );
    expect(hospital).toBeLessThan(4);
    await screenshot(page, 'M6', 'hospital');
    expect(errors).toEqual([]);
  });

  test('evasion: unseen outside the search area the heat drops a level at a time', async ({ page }) => {
    const errors = await bootGame(page, BOOT);
    await settle(page);
    await command(page, 'traffic off');
    await command(page, 'peds off');
    await command(page, 'police hold on');
    await command(page, 'heat 2');
    // Far away from where they last saw the player (the Gantry Point station sidewalk).
    const services = await probe<ServiceRow[]>(page, 'services');
    const away = services.find((s) => s.name.includes('Gantry') && s.kind === 'station');
    expect(away).toBeDefined();
    await command(page, `tpplayer ${away?.x.toFixed(1)} ${away?.z.toFixed(1)}`);
    await settle(page);
    let p = await police(page, (p) => p.evading || p.level < 2, 10);
    expect(p.seen).toBe(false);
    await police(page, (p) => p.level === 1, 30);
    p = await police(page, (p) => p.level === 0, 30);
    expect(p.heat).toBe(0);
    expect(errors).toEqual([]);
  });

  test('Fresh Coat: refused while seen pulling in, then new paint clears the heat for the fee', async ({
    page,
  }) => {
    const errors = await bootGame(page, BOOT);
    await settle(page);
    await command(page, 'traffic off');
    await command(page, 'peds off');
    await command(page, 'police hold on');
    // Go to the Gantry Point side on foot (streamed ground), take a car, line up at the bay.
    const services = await probe<ServiceRow[]>(page, 'services');
    const station = services.find((s) => s.name.includes('Gantry') && s.kind === 'station');
    const bay = services.find((s) => s.kind === 'freshCoat' && s.name.includes('Gantry'));
    expect(station && bay).toBeTruthy();
    if (!station || !bay) return;
    // 25 m up the street from the bay (so the new car does not start inside it).
    const sx = bay.x - Math.sin(bay.yaw) * 25;
    const sz = bay.z - Math.cos(bay.yaw) * 25;
    await command(page, `tpplayer ${sx.toFixed(1)} ${sz.toFixed(1)}`);
    await settle(page);
    await command(page, 'spawncar meridian enter');
    await waitProbe<VehicleProbe>(page, 'vehicle', (v) => v.phase === 'driving', 30);
    await command(page, 'freshcoat 9');
    await waitTicks(page, 60);
    const colour = (await probe<VehicleProbe>(page, 'vehicle')).colour;
    const start = await probe<PoliceProbe>(page, 'police');
    const money = start.money;
    const resprays = start.resprays;
    const atBay = { x: bay.x, z: bay.z };
    // Seen: the police keep spotting the player all the way in.
    const messages = await creep(page, { ...atBay, within: 4.5, watched: true });
    expect(messages.join(' | ')).toContain('saw you');
    let p = await probe<PoliceProbe>(page, 'police');
    expect(p.level).toBe(2);
    expect(p.resprays).toBe(resprays);
    // Back out (still watched), lie low a moment (nobody sees the player), and pull in again.
    await creep(page, { ...atBay, beyond: 9, watched: true });
    expect((await probe<PoliceProbe>(page, 'police')).resprays).toBe(resprays);
    await waitTicks(page, 90);
    p = await probe<PoliceProbe>(page, 'police');
    expect(p.seen).toBe(false);
    await creep(page, { ...atBay, within: 4.5, watched: false });
    p = await police(page, (p) => p.resprays > 0, 10);
    expect(p.resprays).toBe(resprays + 1);
    expect(p.level).toBe(0);
    expect(p.money).toBe(money - 200);
    expect((await probe<VehicleProbe>(page, 'vehicle')).colour).not.toBe(colour);
    await screenshot(page, 'M6', 'fresh-coat');
    expect(errors).toEqual([]);
  });
});
