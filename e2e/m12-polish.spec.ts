import { expect, test, type Page } from '@playwright/test';
import { bootGame, drawnNow, probe, runCommand, screenshot, waitTicks } from './helpers';

interface EndingProbe {
  shown: number;
  open: boolean;
  pending: boolean;
}

interface SceneGraphProbe {
  objects: number;
  casters: number;
  byType: Record<string, number>;
  rigs: number;
  hiddenRigs: number;
  sharedDepth: number;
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

test.describe('M12 polish', () => {
  test('passing the finale shows the story-complete card, then free roam goes on', async ({ page }) => {
    test.setTimeout(240_000);
    const errors = await bootGame(page, BOOT);
    await settle(page);
    await command(page, 'mission start harbor-lights');
    await waitTicks(page, 30);
    await command(page, 'mission pass');
    // The pass card first, then the end card (the game pauses under it).
    await page.waitForFunction(() => (window.__HARBOR__?.probe('ending') as EndingProbe).open, undefined, {
      timeout: 90_000,
    });
    const card = page.getByTestId('story-complete');
    await expect(card).toBeVisible();
    await expect(card).toContainText('STORY COMPLETE');
    await expect(card.getByTestId('stats-panel')).toContainText('Story missions passed');
    expect(
      await probe<{ open: boolean; screen: string | null; paused: boolean }>(page, 'menu'),
    ).toMatchObject({
      open: true,
      screen: 'storyComplete',
      paused: true,
    });
    await screenshot(page, 'M12', 'story-complete');
    await page.getByTestId('story-continue').click();
    await expect(card).toBeHidden();
    const ending = await probe<EndingProbe>(page, 'ending');
    expect(ending).toMatchObject({ shown: 1, open: false, pending: false });
    // Free roam again: the simulation runs.
    await waitTicks(page, 30);
    expect(errors).toEqual([]);
  });

  test('bones stay out of the render traversals and casters share depth materials', async ({ page }) => {
    test.setTimeout(180_000);
    const errors = await bootGame(page, BOOT);
    await settle(page);
    await waitTicks(page, 60);
    await drawnNow(page);
    const graph = await probe<SceneGraphProbe>(page, 'sceneGraph');
    expect(graph.byType['SkinnedMesh'] ?? 0).toBeGreaterThan(0);
    // Every rig's root bone is hidden: the render and shadow passes skip the whole bone subtree.
    expect(graph.rigs).toBeGreaterThan(0);
    expect(graph.hiddenRigs).toBe(graph.rigs);
    // Shadow casters get a shared depth material per variant (no program switches between draws).
    expect(graph.sharedDepth).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });
});
