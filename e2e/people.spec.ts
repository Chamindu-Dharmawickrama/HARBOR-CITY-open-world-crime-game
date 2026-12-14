import { expect, test, type Page } from '@playwright/test';
import { bootGame, probe, runCommand, screenshot, waitTicks } from './helpers';

interface LabProbe {
  phase: number[];
  mode: string;
  people: number;
  vertices: number[];
  farVertices: number[];
  styles: string[];
}

interface PedsProbe {
  count: number;
  nearBuilt: number;
  nearShown: number;
  glancing: number;
}

async function command(page: Page, line: string): Promise<string> {
  const result = await runCommand(page, line);
  expect(result.ok, result.output).toBe(true);
  return result.output;
}

async function frames(page: Page, n: number): Promise<void> {
  await page.evaluate(
    (count) =>
      new Promise<void>((resolve) => {
        let left = count;
        const step = (): void => {
          left -= 1;
          if (left <= 0) resolve();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    n,
  );
}

test.describe('People — bodies, gaits, stances', () => {
  test.describe.configure({ timeout: 240_000 });

  test('the character lab walks and stands a varied cast without errors', async ({ page }) => {
    const errors = await bootGame(page, 'scene=lab&test=1&preset=low');
    await command(page, 'lab cast random 7 5');
    await command(page, 'lab mode walk 1.4');
    const first = await probe<LabProbe>(page, 'lab');
    expect(first.people).toBe(5);
    for (let i = 0; i < 5; i++) {
      expect(first.vertices[i]).toBeGreaterThan(2500);
      expect(first.farVertices[i]).toBeLessThan(first.vertices[i] / 2);
    }
    // Everyone carries themselves differently.
    expect(new Set(first.styles).size).toBeGreaterThan(1);
    await frames(page, 30);
    const walking = await probe<LabProbe>(page, 'lab');
    expect(walking.phase.some((p, i) => Math.abs(p - first.phase[i]) > 0.01)).toBe(true);
    await screenshot(page, 'People', 'walk-lineup');
    await command(page, 'lab cam side 2 0');
    await frames(page, 5);
    await screenshot(page, 'People', 'walk-side');
    await command(page, 'lab mode idle');
    await command(page, 'lab cam lineup');
    await frames(page, 150);
    await screenshot(page, 'People', 'stand-lineup');
    await command(page, 'lab cam face 1');
    await frames(page, 5);
    await screenshot(page, 'People', 'face');
    expect(errors).toEqual([]);
  });

  test('city crowds build their near meshes lazily; the player stands without bobbing', async ({ page }) => {
    const errors = await bootGame(page, 'test=1&preset=low');
    await page.waitForFunction(
      () => {
        const p = window.__HARBOR__?.probe('player') as { placing: boolean; mode: string } | undefined;
        return p !== undefined && !p.placing && p.mode === 'ground';
      },
      undefined,
      { timeout: 90_000 },
    );
    await command(page, 'time 12:00 0');
    // Sim-time budget (SwiftShader runs the sim slower than real time).
    const start = await page.evaluate(() => window.__HARBOR__?.tick() ?? 0);
    let peds = await probe<PedsProbe>(page, 'peds');
    while (peds.count < 8) {
      const tick = await page.evaluate(() => window.__HARBOR__?.tick() ?? 0);
      if (tick > start + 60 * 60) throw new Error(`crowd never filled: ${JSON.stringify(peds)}`);
      await waitTicks(page, 30);
      peds = await probe<PedsProbe>(page, 'peds');
    }
    // Only people within the detail distance (Low: 16 m) have their near mesh.
    expect(peds.nearBuilt).toBeLessThan(peds.count);
    expect(peds.nearShown).toBeLessThanOrEqual(peds.nearBuilt);
    await screenshot(page, 'People', 'city-crowd');
    // Standing still, the player's capsule (and so the body) stays put: it used to pop up by the
    // controller's 5 cm nudge every other physics step, which shook the whole body.
    interface TraceProbe {
      recording: boolean;
      ticks: { y: number[]; grounded: boolean[] };
    }
    await command(page, 'animtrace 1 0');
    await page.waitForFunction(
      () => (window.__HARBOR__?.probe('animTrace') as TraceProbe | undefined)?.recording === false,
      undefined,
      { timeout: 60_000 },
    );
    const trace = await probe<TraceProbe>(page, 'animTrace');
    expect(trace.ticks.y.length).toBeGreaterThan(10);
    expect(Math.max(...trace.ticks.y) - Math.min(...trace.ticks.y)).toBeLessThan(0.002);
    expect(trace.ticks.grounded.every(Boolean)).toBe(true);
    expect(errors).toEqual([]);
  });
});
