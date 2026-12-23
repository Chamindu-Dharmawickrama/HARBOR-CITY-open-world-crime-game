import { expect, test, type Page } from '@playwright/test';
import { screenshot } from './helpers';

/** Normal play (no test API: full screen is on), as a player opens it. */
async function expectTitle(page: Page): Promise<void> {
  await expect(page.getByTestId('title-menu')).toBeVisible({ timeout: 90_000 });
}

test('Exit game closes a tab that has shown nothing but the game', async ({ page, context }) => {
  // Opened from a link, as from the terminal or a bookmark in a new tab.
  await page.goto('/exit.html');
  await page.getByTestId('exit-again').evaluate((a: HTMLAnchorElement) => {
    a.target = '_blank';
    a.href = './?preset=low';
  });
  const opened = context.waitForEvent('page');
  await page.getByTestId('exit-again').click();
  const game = await opened;
  await expectTitle(game);
  expect(await game.evaluate(() => history.length)).toBe(1);

  const closed = game.waitForEvent('close');
  await game.getByTestId('title-exit').click();
  await closed;
});

test('where the browser keeps the tab, Exit game shuts the game down and says so', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // An earlier page in the same tab: the browser refuses to let the game close it.
  await page.goto('/exit.html');
  await page.goto('/?preset=low&seed=7');
  await expectTitle(page);
  // Into full screen first, as in play.
  await page.getByTestId('title-settings').click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true);
  await page.getByTestId('title-menu').getByTestId('menu-back').click();

  await page.getByTestId('title-exit').click();
  await expect(page.getByTestId('exit-page')).toContainText('You can close this tab now');
  await expect(page.locator('canvas')).toHaveCount(0);
  expect(await page.evaluate(() => document.fullscreenElement)).toBeNull();
  await screenshot(page, 'M10', 'exit-page');

  // "Play again" opens the same city.
  await page.getByTestId('exit-again').click();
  await expect(page).toHaveURL(/\/\?preset=low&seed=7$/);
  await expectTitle(page);
  await screenshot(page, 'M10', 'title-exit');
  expect(errors).toEqual([]);
});
