import { mkdirSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import type { HarborTestApi } from '../src/debug/test-api';

export type { HarborTestApi };

/**
 * Opens the game with the given query, collects console errors and page errors, and waits
 * until the test API reports ready (engine booted and a few frames rendered).
 */
export async function bootGame(page: Page, query = 'test=1&preset=low'): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  await page.goto(`/?${query}`);
  await page.waitForFunction(() => window.__HARBOR__?.ready === true, undefined, { timeout: 90_000 });
  return errors;
}

/** Slowest simulation the waits put up with (ticks per second; real time is 60). */
const MIN_TICK_RATE = 5;

/** Wall-clock limit for a wait of `ticks` fixed steps (the test's own timeout still applies). */
const wallLimit = (ticks: number): number => 60_000 + (ticks / MIN_TICK_RATE) * 1000;

/** Waits until the simulation has advanced by at least `ticks` fixed steps. */
export async function waitTicks(page: Page, ticks: number): Promise<number> {
  const start = await page.evaluate(() => window.__HARBOR__?.tick() ?? 0);
  await page.waitForFunction((target) => (window.__HARBOR__?.tick() ?? 0) >= target, start + ticks, {
    timeout: wallLimit(ticks),
  });
  return page.evaluate(() => window.__HARBOR__?.tick() ?? 0);
}

export async function runCommand(page: Page, command: string): Promise<{ ok: boolean; output: string }> {
  return page.evaluate((c) => {
    const api = window.__HARBOR__;
    if (!api) throw new Error('test API missing');
    return api.run(c);
  }, command);
}

export async function probe<T>(page: Page, name: string): Promise<T> {
  return (await page.evaluate((n) => {
    const api = window.__HARBOR__;
    if (!api) throw new Error('test API missing');
    return api.probe(n);
  }, name)) as T;
}

/**
 * Waits until a probe satisfies `check` and returns the value that did. The budget is simulated
 * seconds, not wall-clock time: what is tested is how long the game takes, and on a busy machine or
 * a small CI runner the simulation can run slower than real time. `check` runs in the page every
 * frame, so it must be self-contained.
 */
export async function waitProbe<T>(
  page: Page,
  name: string,
  check: (value: T) => boolean,
  simSeconds = 60,
): Promise<T> {
  const ticks = simSeconds * 60;
  const start = await page.evaluate(() => window.__HARBOR__?.tick() ?? 0);
  const expression = `(() => {
    const api = window.__HARBOR__;
    const value = api.probe(${JSON.stringify(name)});
    if ((${check.toString()})(value)) return { met: true, value };
    return api.tick() >= ${start + ticks} ? { met: false, value } : false;
  })()`;
  const handle = await page.waitForFunction(expression, undefined, { timeout: wallLimit(ticks) });
  const result = (await handle.jsonValue()) as { met: boolean; value: T };
  if (!result.met)
    throw new Error(
      `probe ${name}: ${check.toString()} not reached in ${simSeconds} simulated s: ${JSON.stringify(result.value).slice(0, 1200)}`,
    );
  return result.value;
}

/**
 * Waits until the canvas shows the game as it is now. On a software renderer only some frames are
 * drawn (see `GameRenderer.paceDraws`), so the picture can be older than the simulation.
 */
export async function drawnNow(page: Page): Promise<void> {
  const from = await page.evaluate(() => {
    const api = window.__HARBOR__;
    api?.requestDraw();
    return api?.framesDrawn() ?? -1;
  });
  if (from < 0) return; // Normal play without the test API: every frame is drawn.
  // A frame still being drawn is counted already, so the next one shows the state from now on.
  await page.waitForFunction((n) => (window.__HARBOR__?.framesDrawn() ?? 0) > n, from, {
    timeout: 60_000,
  });
}

/** Saves a screenshot under test-results/screenshots/<milestone>/<name>.png. */
export async function screenshot(page: Page, milestone: string, name: string): Promise<string> {
  const dir = path.join('test-results', 'screenshots', milestone);
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${name}.png`);
  await drawnNow(page);
  await page.screenshot({ path: file });
  return file;
}
