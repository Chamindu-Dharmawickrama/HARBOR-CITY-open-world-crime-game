import { expect, test, type Page } from '@playwright/test';
import { SETTINGS_VERSION } from '../src/save/settings-store';
import { bootGame, probe, runCommand, screenshot, waitProbe, waitTicks } from './helpers';

interface AudioProbe {
  state: string;
  worklet: string;
  sampleRate: number;
  sounds: number;
  voices: { active: number; cap: number; peak: number; steals: number; dropped: number; played: number };
  engines: { active: number; size: number };
  sirens: { vehicle: number; doppler: number; mode: string }[];
  passby: { running: boolean; approachMax: number; recedeMin: number; samples: number } | null;
  radio: { on: boolean; station: string; segment: string; notes: number; lines: number; hud: string };
  dialogue: {
    lines: number;
    voiced: number;
    unvoiced: number;
    source: string;
    syllables: number;
    speaking: boolean;
    speaker: string;
    ducked: boolean;
    fetchedKB: number;
    errors: string[];
  };
  ambience: { traffic: number; district: string | null };
  reverb: { street: number; tunnel: number; interior: number } | null;
  /** Gain each bus applies now, and its post-volume RMS once `audio meter` is on. */
  buses: Record<string, number>;
  levels: Record<string, number>;
  footsteps: number;
  /** Gait cycles the player's animation ran while moving. */
  stepCycles: number;
  lastStep: string | null;
  errors: string[];
}

interface PlayerProbe {
  speed: number;
}

interface SettingsProbe {
  version: number;
  audio: { volumes: Record<string, number>; muted: Record<string, boolean> };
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

/**
 * Waits until the audio probe satisfies `check` (serialised into the page: self-contained) and returns
 * the value that did: a second read would be a round trip later, when a sound can be over.
 */
async function audio(page: Page, check: (a: AudioProbe) => boolean, timeout = 60_000): Promise<AudioProbe> {
  const expression = `(() => {
    const value = window.__HARBOR__.probe('audio');
    return (${check.toString()})(value) ? { value } : false;
  })()`;
  const met = await page.waitForFunction(expression, undefined, { timeout }).catch(async (error: unknown) => {
    const a = await probe<AudioProbe>(page, 'audio');
    throw new Error(`audio: ${check.toString()} not reached: ${JSON.stringify(a)} (${String(error)})`);
  });
  return ((await met.jsonValue()) as { value: AudioProbe }).value;
}

/** What a spoken line did while it played. */
interface SpokenLine {
  /** Place in the conversation, from 1. */
  number: number;
  speaker: string;
  source: string;
  /** Frames it was seen playing in; the mix was ducked in one of them; loudest voice bus level. */
  frames: number;
  ducked: boolean;
  level: number;
}

/**
 * Records every spoken line from inside the page, frame by frame, and waits until one was heard with
 * the mix ducked under it. Lines last a few seconds of real time however slow the machine is: a check
 * from outside the page can come after the end of one.
 */
async function hearLine(page: Page, simSeconds: number): Promise<SpokenLine> {
  const result = await page.evaluate(async (ticks) => {
    const api = window.__HARBOR__;
    if (!api) throw new Error('test API missing');
    const lines: SpokenLine[] = [];
    const start = api.tick();
    const heard = await new Promise<SpokenLine | null>((resolve) => {
      const frame = (): void => {
        const a = api.probe('audio') as AudioProbe;
        const d = a.dialogue;
        if (d.speaking) {
          let line = lines.at(-1);
          if (line?.number !== d.lines) {
            line = {
              number: d.lines,
              speaker: d.speaker,
              source: d.source,
              frames: 0,
              ducked: false,
              level: 0,
            };
            lines.push(line);
          }
          line.frames++;
          line.ducked ||= d.ducked;
          line.level = Math.max(line.level, a.levels['voice']);
          if (line.ducked && line.level > 0.001) return resolve(line);
        }
        if (api.tick() - start >= ticks) return resolve(null);
        requestAnimationFrame(frame);
      };
      frame();
    });
    return { heard, lines, last: api.probe('audio') };
  }, simSeconds * 60);
  if (!result.heard)
    throw new Error(
      `no spoken line heard in ${simSeconds} simulated s: ${JSON.stringify(result.lines)} ${JSON.stringify(result.last)}`,
    );
  return result.heard;
}

/** The real start-up path: audio stays locked until the player clicks the game. */
async function clickToStart(page: Page): Promise<AudioProbe> {
  expect((await probe<AudioProbe>(page, 'audio')).state).toBe('locked');
  await page.locator('#game-canvas').click({ position: { x: 480, y: 270 } });
  return audio(page, (a) => a.state === 'running' && a.worklet === 'ready', 30_000);
}

async function key(page: Page, code: string, down: boolean): Promise<void> {
  await page.evaluate(
    ([c, d]) => (d ? window.__HARBOR__?.input.keyDown(c) : window.__HARBOR__?.input.keyUp(c)),
    [code, down] as const,
  );
}

/**
 * Seconds of animation played since the call: characters move by frame time, of which the game loop
 * counts at most 0.25 s per frame, so a long frame takes more wall-clock time than that. Read together
 * with the audio probe (one frame: no round trip between the two).
 */
async function animationClock(page: Page): Promise<() => Promise<{ seconds: number; audio: AudioProbe }>> {
  const handle = await page.evaluateHandle(() => {
    const clock = { seconds: 0 };
    let last = performance.now();
    const frame = (now: number): void => {
      clock.seconds += Math.min(Math.max(0, now - last) / 1000, 0.25);
      last = now;
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    return clock;
  });
  return () =>
    handle.evaluate((c) => ({
      seconds: c.seconds,
      audio: window.__HARBOR__?.probe('audio') as AudioProbe,
    }));
}

test.describe('M9 — audio and radio', () => {
  test('the first click starts the AudioContext with every part running and no errors', async ({ page }) => {
    const errors = await bootGame(page, BOOT);
    await settle(page);
    const a = await clickToStart(page);
    expect(a.sampleRate).toBeGreaterThan(20_000);
    expect(a.sounds).toBeGreaterThan(100);
    expect(a.engines.size).toBe(5);
    expect(a.voices.cap).toBe(32);
    expect(a.errors).toEqual([]);
    // The ambience follows the place (downtown street) and the reverb is set.
    const later = await audio(page, (x) => x.ambience.traffic > 0 && x.reverb !== null);
    expect(later.ambience.district).toBe('meridian');
    expect(later.reverb?.street ?? 0).toBeGreaterThan(0);

    // Pause menu → Audio: a slider changes the stored mix.
    await page.evaluate(() => window.__HARBOR__?.input.keyDown('Escape'));
    await expect(page.getByTestId('pause-menu')).toBeVisible();
    await page.evaluate(() => window.__HARBOR__?.input.keyUp('Escape'));
    await page.getByTestId('menu-settings').click();
    await page.getByTestId('menu-audio').click();
    await expect(page.getByTestId('audio-panel')).toBeVisible();
    await page.getByTestId('audio-volume-radio').fill('40');
    await page.getByTestId('audio-mute-ambience').check();
    // Background music has its own slider: it changes the music bus at once (while paused too).
    await expect(page.getByTestId('audio-volume-music')).toBeVisible();
    await page.getByTestId('audio-volume-music').fill('30');
    await audio(page, (x) => Math.abs(x.buses['music'] - 0.3) < 0.01, 10_000);
    await page.getByTestId('audio-mute-music').check();
    await audio(page, (x) => x.buses['music'] < 0.001, 10_000);
    await screenshot(page, 'M9', 'audio-panel');
    const settings = await probe<SettingsProbe>(page, 'settings');
    expect(settings.version).toBe(SETTINGS_VERSION);
    expect(settings.audio.volumes['radio']).toBeCloseTo(0.4, 5);
    expect(settings.audio.volumes['music']).toBeCloseTo(0.3, 5);
    expect(settings.audio.muted['music']).toBe(true);
    expect(settings.audio.muted['ambience']).toBe(true);
    // The other buses keep their own levels.
    const mix = await probe<AudioProbe>(page, 'audio');
    expect(mix.buses['radio']).toBeCloseTo(0.4, 2);
    expect(mix.buses['sfx']).toBeCloseTo(1, 2);
    await page.getByTestId('audio-reset').click();
    expect((await probe<SettingsProbe>(page, 'settings')).audio.muted['ambience']).toBe(false);
    await page.getByTestId('menu-back').click();
    await page.getByTestId('menu-resume').click();
    await expect(page.getByTestId('pause-menu')).toBeHidden();
    expect((await probe<AudioProbe>(page, 'audio')).errors).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('the voice limiter holds its cap in a firefight', async ({ page }) => {
    const errors = await bootGame(page, BOOT);
    await settle(page);
    await clickToStart(page);
    await command(page, 'god on');
    await command(page, 'arena');
    await settle(page);
    // Sample the active voice count while the squad shoots, then pile a burst on top.
    let maxActive = 0;
    const cap = (await probe<AudioProbe>(page, 'audio')).voices.cap;
    for (let i = 0; i < 12; i++) {
      await waitTicks(page, 20);
      const a = await probe<AudioProbe>(page, 'audio');
      maxActive = Math.max(maxActive, a.voices.active);
      if (i === 6) await command(page, 'audio burst 64');
      const b = await probe<AudioProbe>(page, 'audio');
      maxActive = Math.max(maxActive, b.voices.active);
    }
    const a = await probe<AudioProbe>(page, 'audio');
    await screenshot(page, 'M9', 'firefight');
    expect(a.voices.played).toBeGreaterThan(40);
    expect(maxActive).toBeLessThanOrEqual(cap);
    expect(a.voices.peak).toBeLessThanOrEqual(cap);
    expect(a.voices.peak).toBeGreaterThan(cap / 2);
    expect(a.voices.steals + a.voices.dropped).toBeGreaterThan(0);
    expect(a.errors).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('a siren passing by rises in pitch while approaching and falls after', async ({ page }) => {
    const errors = await bootGame(page, BOOT);
    await settle(page);
    await clickToStart(page);
    await command(page, 'passby 30');
    await audio(page, (a) => a.sirens.length > 0, 30_000);
    // 320 m at 30 m/s: 11 s of simulation.
    const done = await waitProbe<AudioProbe>(
      page,
      'audio',
      (a) => a.passby !== null && !a.passby.running,
      30,
    );
    const pb = done.passby;
    expect(pb).not.toBeNull();
    if (!pb) return;
    expect(pb.samples).toBeGreaterThan(10);
    expect(pb.approachMax).toBeGreaterThan(1.01);
    expect(pb.recedeMin).toBeLessThan(0.99);
    expect(done.errors).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('the car radio plays and the radio key switches the station', async ({ page }) => {
    const errors = await bootGame(page, BOOT);
    await settle(page);
    await clickToStart(page);
    await command(page, 'spawncar meridian enter');
    let a = await audio(page, (x) => x.radio.on && x.radio.station !== 'OFF', 60_000);
    const first = a.radio.station;
    await expect(page.getByTestId('radio-station')).toContainText(first);
    // Music (or a DJ / ad) is on air.
    await audio(page, (x) => x.radio.notes > 0 || x.radio.lines > 0, 30_000);
    // Radio key (R): next station on the dial.
    await key(page, 'KeyR', true);
    await waitTicks(page, 3);
    await key(page, 'KeyR', false);
    await page.waitForFunction(
      (f) => (window.__HARBOR__?.probe('audio') as AudioProbe | undefined)?.radio.station !== f,
      first,
      { timeout: 30_000 },
    );
    a = await probe<AudioProbe>(page, 'audio');
    expect(a.radio.station).not.toBe(first);
    expect(a.radio.on).toBe(true);
    await expect(page.getByTestId('radio-station')).toContainText(a.radio.station);
    await screenshot(page, 'M9', 'radio');
    expect(a.errors).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('footsteps follow the animation: the running and walking cadence, alternating feet', async ({
    page,
  }) => {
    const errors = await bootGame(page, `${BOOT}&weather=clear&time=12:00`);
    await settle(page);
    await clickToStart(page);
    // Only the player walks (NPC steps count too).
    await command(page, 'peds off');
    await command(page, 'peds clear');
    await command(page, 'traffic off');
    await waitTicks(page, 30);
    const still = (await probe<AudioProbe>(page, 'audio')).footsteps;
    await waitTicks(page, 60);
    expect((await probe<AudioProbe>(page, 'audio')).footsteps).toBe(still);

    // Run (default pace, 4.6 m/s): two steps per 0.68 s run cycle.
    const keys = async (codes: string[], down: boolean): Promise<void> => {
      for (const c of codes) await key(page, c, down);
    };
    const clock = await animationClock(page);
    const stride = async (
      codes: string[],
      ticks: number,
    ): Promise<{ steps: number; cycles: number; rate: number; speed: number; last: string }> => {
      await keys(codes, true);
      await waitTicks(page, 40); // up to speed
      const from = await clock();
      const before = from.audio;
      let speed = 0;
      for (let i = 0; i < ticks / 30; i++) {
        await waitTicks(page, 30);
        speed += (await probe<PlayerProbe>(page, 'player')).speed / (ticks / 30);
      }
      const to = await clock();
      const a = to.audio;
      const seconds = to.seconds - from.seconds;
      await keys(codes, false);
      const steps = a.footsteps - before.footsteps;
      return {
        steps,
        cycles: a.stepCycles - before.stepCycles,
        rate: (2 * (a.stepCycles - before.stepCycles)) / seconds,
        speed,
        last: a.lastStep ?? '',
      };
    };
    // The animation runs on frame time; at SwiftShader frame rates the sim is slower than it, so
    // steps are counted against the gait cycles the player's animation ran: two per cycle.
    const run = await stride(['KeyW'], 180);
    expect(run.speed).toBeGreaterThan(3.5);
    expect(run.last).toMatch(/^(hard|grass|gravel|metal):run:[LR]$/);
    expect(run.steps).toBeGreaterThan(5);
    expect(Math.abs(run.steps - 2 * run.cycles)).toBeLessThanOrEqual(1.5);
    await waitTicks(page, 60);

    // Walk (Z held, 1.6 m/s): the walking set, at the slower walk cadence (1.05 s vs 0.68 s cycles).
    const walked = await stride(['KeyZ', 'KeyS'], 180);
    expect(walked.speed).toBeGreaterThan(1);
    expect(walked.speed).toBeLessThan(2.5);
    expect(walked.last).toMatch(/:walk:[LR]$/);
    expect(walked.steps).toBeGreaterThan(3);
    expect(Math.abs(walked.steps - 2 * walked.cycles)).toBeLessThanOrEqual(1.5);
    expect(run.rate).toBeGreaterThan(walked.rate * 1.2);

    // Standing again: silence.
    await waitTicks(page, 40);
    const stopped = (await probe<AudioProbe>(page, 'audio')).footsteps;
    await waitTicks(page, 90);
    expect((await probe<AudioProbe>(page, 'audio')).footsteps).toBe(stopped);
    expect((await probe<AudioProbe>(page, 'audio')).errors).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('the Music slider sets the radio songs apart in real time and is remembered', async ({ page }) => {
    const errors = await bootGame(page, BOOT);
    await settle(page);
    await clickToStart(page);
    await command(page, 'audio meter');
    await command(page, 'spawncar meridian enter');
    // A song on air reaches the music bus.
    await audio(page, (x) => x.radio.on && x.radio.segment === 'song' && x.radio.notes > 0, 120_000);
    await audio(page, (x) => x.levels['music'] > 0.0005, 30_000);
    const station = (await probe<AudioProbe>(page, 'audio')).radio.station;

    // Turn the music down to silence from the pause menu: the song fades, the radio keeps playing.
    await page.evaluate(() => window.__HARBOR__?.input.keyDown('Escape'));
    await expect(page.getByTestId('pause-menu')).toBeVisible();
    await page.evaluate(() => window.__HARBOR__?.input.keyUp('Escape'));
    await page.getByTestId('menu-settings').click();
    await page.getByTestId('menu-audio').click();
    await page.getByTestId('audio-volume-music').fill('0');
    await audio(page, (x) => x.buses['music'] < 0.001 && x.levels['music'] < 0.00005, 10_000);
    let a = await probe<AudioProbe>(page, 'audio');
    expect(a.radio.on).toBe(true);
    expect(a.radio.station).toBe(station);
    expect(a.buses['radio']).toBeGreaterThan(0.5);
    // And back up: the same song plays on.
    await page.getByTestId('audio-volume-music').fill('50');
    await audio(page, (x) => Math.abs(x.buses['music'] - 0.5) < 0.01 && x.levels['music'] > 0.0002, 10_000);
    await page.getByTestId('menu-back').click();
    await page.getByTestId('menu-resume').click();
    await expect(page.getByTestId('pause-menu')).toBeHidden();
    a = await probe<AudioProbe>(page, 'audio');
    expect(a.radio.station).toBe(station);
    expect(a.errors).toEqual([]);
    expect(errors).toEqual([]);

    // A new session starts with the stored level.
    await bootGame(page, BOOT);
    const settings = await probe<SettingsProbe>(page, 'settings');
    expect(settings.audio.volumes['music']).toBeCloseTo(0.5, 5);
    expect(settings.audio.muted['music']).toBe(false);
  });

  test('a mission dialogue line is spoken by the character’s rendered voice', async ({ page }) => {
    const errors = await bootGame(page, BOOT);
    await settle(page);
    await clickToStart(page);
    await command(page, 'audio meter');
    await command(page, 'mission start fresh-off-the-ferry');
    await settle(page);
    // Nothing to see here: a frame drawn without a GPU can take longer than a line does.
    await page.evaluate(() => window.__HARBOR__?.holdDraws(true));
    // The clip comes from the mission's voice pack and sounds on the voice bus, with the rest of
    // the mix ducked under it; no line falls back to babble.
    const line = await hearLine(page, 30);
    expect(line.speaker).toBe(['cass', 'dez', 'cass', 'dez'][line.number - 1]);
    expect(line.source).toBe('file');
    const a = await probe<AudioProbe>(page, 'audio');
    expect(a.dialogue.voiced).toBeGreaterThan(0);
    expect(a.dialogue.unvoiced).toBe(0);
    expect(a.dialogue.syllables).toBe(0);
    expect(a.dialogue.fetchedKB).toBeGreaterThan(0);
    expect(a.dialogue.errors).toEqual([]);
    expect(a.errors).toEqual([]);
    expect(errors).toEqual([]);
  });
});
