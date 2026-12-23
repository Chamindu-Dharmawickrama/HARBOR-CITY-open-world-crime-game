import { expect, test, type Page } from '@playwright/test';
import { bootGame, drawnNow, runCommand, waitTicks } from './helpers';

/** Mean brightness of the picture. */
async function brightness(page: Page): Promise<number> {
  await drawnNow(page);
  return page.evaluate(() => {
    const c = window.__HARBOR__?.canvasProbe();
    return c ? 0.21 * c.meanR + 0.72 * c.meanG + 0.07 * c.meanB : 0;
  });
}

/** Takes the graphics context away (true), as a driver reset does, or gives it back (false). */
async function setLost(page: Page, lost: boolean): Promise<void> {
  await page.evaluate((take) => {
    const canvas = document.querySelector('canvas');
    const gl = canvas?.getContext('webgl2');
    const w = window as { lostContext?: WEBGL_lose_context };
    w.lostContext ??= gl?.getExtension('WEBGL_lose_context') ?? undefined;
    if (!w.lostContext) throw new Error('no WEBGL_lose_context');
    if (take) w.lostContext.loseContext();
    else w.lostContext.restoreContext();
  }, lost);
}

test('REG-R10: a lost graphics context pauses the game with a message and comes back', async ({ page }) => {
  await bootGame(page, 'test=1&preset=low&time=12:00&weather=clear');
  expect((await runCommand(page, 'time 12:00 0')).ok).toBe(true);
  await waitTicks(page, 30);
  const before = await brightness(page);
  expect(before).toBeGreaterThan(0.05);
  await setLost(page, true);
  await page.waitForTimeout(1000);
  const tick = (): Promise<number> => page.evaluate(() => window.__HARBOR__?.tick() ?? 0);
  const from = await tick();
  await page.waitForTimeout(1500);
  const steps = (await tick()) - from;

  // Known, not fixed yet (P1-10). From here on the test is expected to fail; everything above must work.
  test.fail();
  expect(steps, 'steps while the picture is gone').toBe(0);
  await expect(page.getByText(/graphics/i)).toBeVisible();
  await setLost(page, false);
  await expect(page.getByText(/graphics/i)).toBeHidden();
  await waitTicks(page, 60);
  expect(Math.abs((await brightness(page)) / before - 1), 'change of brightness').toBeLessThan(0.03);
});
