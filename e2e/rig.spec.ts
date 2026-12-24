import { expect, test } from '@playwright/test';
import { PICTURE_ORDER, SIMULATION_ORDER } from '../src/game/rig/system-order';
import { bootGame, probe } from './helpers';

/** Systems by phase, in the order in which they run. */
interface Order {
  fixed: Record<string, string[]>;
  render: Record<string, string[]>;
}

test('REG-Q01: the game runs the systems of the collision rig in the same order', async ({ page }) => {
  await bootGame(page);
  const { fixed, render } = await probe<Order>(page, 'scheduler');
  /** The game has more systems (missions, police …); the ones it shares with the rig keep their order. */
  const shared = (phases: Record<string, string[]>, wanted: Record<string, readonly string[]>): object =>
    Object.fromEntries(
      Object.entries(wanted).map(([phase, names]) => [phase, phases[phase].filter((n) => names.includes(n))]),
    );
  expect(shared(fixed, SIMULATION_ORDER)).toEqual(SIMULATION_ORDER);
  expect(shared(render, PICTURE_ORDER)).toEqual(PICTURE_ORDER);
});
