import { expect, test, type Page } from '@playwright/test';
import { bootGame, probe, runCommand, screenshot, waitTicks } from './helpers';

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
  dialogue: { lines: number; syllables: number; speaking: boolean; speaker: string };
  ambience: { traffic: number; district: string | null };
  reverb: { street: number; tunnel: number; interior: number } | null;
  errors: string[];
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

/** Waits until the audio probe satisfies `check` (serialised into the page: self-contained). */
async function audio(page: Page, check: (a: AudioProbe) => boolean, timeout = 60_000): Promise<AudioProbe> {
  const expression = `(${check.toString()})(window.__HARBOR__.probe('audio'))`;
  await page.waitForFunction(expression, undefined, { timeout }).catch(async (error: unknown) => {
    const a = await probe<AudioProbe>(page, 'audio');
    throw new Error(`audio: ${check.toString()} not reached: ${JSON.stringify(a)} (${String(error)})`);
  });
  return probe<AudioProbe>(page, 'audio');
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
    await screenshot(page, 'M9', 'audio-panel');
    const settings = await probe<SettingsProbe>(page, 'settings');
    expect(settings.version).toBe(3);
    expect(settings.audio.volumes['radio']).toBeCloseTo(0.4, 5);
    expect(settings.audio.muted['ambience']).toBe(true);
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
    const done = await audio(page, (a) => a.passby !== null && !a.passby.running, 90_000);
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

  test('a mission dialogue line is spoken by the character’s babble voice', async ({ page }) => {
    const errors = await bootGame(page, BOOT);
    await settle(page);
    await clickToStart(page);
    await command(page, 'mission start fresh-off-the-ferry');
    await settle(page);
    await command(page, 'mission skip');
    const a = await audio(page, (x) => x.dialogue.lines > 0 && x.dialogue.syllables > 3, 60_000);
    expect(a.dialogue.speaker).toBe('dez');
    expect(a.errors).toEqual([]);
    expect(errors).toEqual([]);
  });
});
