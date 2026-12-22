import { expect, test, type Page } from '@playwright/test';
import { screenshot } from './helpers';

const isFullscreen = (page: Page): Promise<boolean> =>
  page.evaluate(() => document.fullscreenElement !== null);

/** Normal play (no test API: tests keep their window), as a player opens it. */
async function openTitle(page: Page): Promise<void> {
  await page.goto('/?preset=low');
  await expect(page.getByTestId('title-menu')).toBeVisible({ timeout: 90_000 });
}

test('the first click opens full screen; the Screen setting switches and is remembered', async ({ page }) => {
  // Normal play draws every frame, which is slow on a software renderer (the test API paces draws).
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openTitle(page);
  expect(await isFullscreen(page)).toBe(false);

  // The click that enters full screen still reaches its button.
  await page.getByTestId('title-settings').click();
  await expect.poll(() => isFullscreen(page)).toBe(true);
  await page.getByTestId('title-menu').getByTestId('menu-settings-graphics').click();
  const screen = page.getByTestId('title-menu').getByTestId('option-screen');
  await expect(screen).toHaveValue('fullscreen');
  await screenshot(page, 'M10', 'settings-screen');

  await screen.selectOption('window');
  await expect.poll(() => isFullscreen(page)).toBe(false);
  // Further clicks leave the window alone.
  await page.getByTestId('title-menu').getByTestId('menu-back').click();
  expect(await isFullscreen(page)).toBe(false);

  await openTitle(page);
  await page.getByTestId('title-settings').click();
  await page.getByTestId('title-menu').getByTestId('menu-settings-graphics').click();
  await expect(screen).toHaveValue('window');
  expect(await isFullscreen(page)).toBe(false);

  await screen.selectOption('fullscreen');
  await expect.poll(() => isFullscreen(page)).toBe(true);
  expect(errors).toEqual([]);
});
