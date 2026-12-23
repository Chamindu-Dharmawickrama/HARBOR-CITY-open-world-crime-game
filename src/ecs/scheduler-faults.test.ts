import { describe, expect, it } from 'vitest';
import { GameLoop } from '../core/loop';
import { Profiler } from '../core/profiler';
import { knownBug } from '../core/testing/known-bug';
import { Scheduler } from './scheduler';

/** The loop and the scheduler joined as in `createEngine`, with frames that the test hands out. */
function runningGame(breaks: (step: number) => boolean): {
  /** Runs frames as long as the loop asks for them. */
  frames(count: number): void;
  /** Steps in which the system after the broken one ran. */
  steps(): number;
  readonly reports: unknown[];
} {
  const scheduler = new Scheduler(new Profiler());
  const reports: unknown[] = [];
  let step = 0;
  let steps = 0;
  scheduler.addFixed({
    name: 'broken',
    phase: 'ai',
    fixedUpdate: () => {
      step++;
      if (breaks(step)) throw new Error('broken system');
    },
  });
  scheduler.addFixed({ name: 'after', phase: 'gameplay', fixedUpdate: () => void steps++ });
  let next: ((timeMs: number) => void) | null = null;
  let time = 0;
  const loop = new GameLoop(
    {
      beginFrame: () => undefined,
      fixedUpdate: (dt) => scheduler.runFixed({ dt, tick: 0, time: 0 }),
      renderUpdate: () => undefined,
      onError: (error) => reports.push(error),
    },
    {
      request: (callback) => {
        next = callback;
        return 1;
      },
      cancel: () => (next = null),
    },
  );
  loop.start();
  return {
    frames: (count) => {
      for (let i = 0; i < count; i++) {
        const frame = next;
        next = null;
        frame?.((time += 1000 / 60));
      }
    },
    steps: () => steps,
    reports,
  };
}

describe('REG-R03: a fault in one system does not end the game', () => {
  it('without a fault every system runs in every step', () => {
    const game = runningGame(() => false);
    game.frames(61);
    expect(game.steps()).toBeGreaterThanOrEqual(59);
    expect(game.reports).toEqual([]);
  });

  knownBug('after a single fault the others go on', () => {
    const game = runningGame((step) => step === 5);
    game.frames(61);
    expect(game.steps()).toBeGreaterThanOrEqual(58);
  });

  knownBug('a system that always fails is switched off and does not fill the log', () => {
    const game = runningGame(() => true);
    game.frames(121);
    expect(game.steps()).toBeGreaterThanOrEqual(118);
    expect(game.reports.length).toBeLessThanOrEqual(3);
  });
});
