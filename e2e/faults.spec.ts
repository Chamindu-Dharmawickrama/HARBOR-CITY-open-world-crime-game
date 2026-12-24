import { expect, test } from '@playwright/test';
import { bootGame, probe, runCommand, waitProbe, waitTicks } from './helpers';

interface Faults {
  contained: boolean;
  parts: Record<string, { reports: number; off: boolean }>;
}

test('REG-R03: a broken system or event handler does not end the game, and the progress is saved', async ({
  page,
}) => {
  await bootGame(page, 'test=1&preset=low&faults=contain');
  expect((await probe<Faults>(page, 'faults')).contained).toBe(true);

  await test.step('once: reported, and nothing else', async () => {
    await runCommand(page, 'fault once');
    await waitTicks(page, 20);
    expect((await probe<Faults>(page, 'faults')).parts).toEqual({ faultTest: { reports: 1, off: false } });
  });

  await test.step('an event handler', async () => {
    await runCommand(page, 'fault event');
    await waitTicks(page, 20);
    expect((await probe<Faults>(page, 'faults')).parts).toHaveProperty(['event game:timeScaleChanged']);
  });

  await test.step('in every step: switched off, with a notice and an autosave', async () => {
    await runCommand(page, 'fault always');
    await waitProbe<Faults>(page, 'faults', (f) => f.parts['faultTest']?.off === true, 5);
    const notice = page.getByRole('status').filter({ hasText: 'Part of the game stopped working' });
    await expect(notice).toContainText('Your progress is saved.');
    await waitTicks(page, 60);
  });

  await test.step('what cannot be contained ends the game, but the progress is written first', async () => {
    await runCommand(page, 'fault fatal');
    const stopped = page.getByRole('alert').filter({ hasText: 'Harbor City stopped' });
    await expect(stopped).toContainText('fault test: fatal');
    await expect(stopped).toContainText('Your progress was saved');
  });
});
