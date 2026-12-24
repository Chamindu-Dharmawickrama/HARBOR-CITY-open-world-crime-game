import { describe, expect, it } from 'vitest';
import { GameLoop } from '../core/loop';
import { Profiler } from '../core/profiler';
import { Scheduler } from './scheduler';

/** The loop and the scheduler joined as in `createEngine`, with frames that the test hands out. */
function runningGame(
  breaks: (step: number) => boolean,
  options: { critical?: true; contained?: boolean } = {},
): {
  /** Runs frames as long as the loop asks for them. */
  frames(count: number): void;
  /** Steps in which the system after the broken one ran. */
  steps(): number;
  /** What was reported, and whether the system was switched off by it. */
  readonly reports: string[];
  /** The error that ended the loop. */
  stoppedBy(): unknown;
} {
  const scheduler = new Scheduler(new Profiler());
  const reports: string[] = [];
  let stoppedBy: unknown = null;
  if (options.contained ?? true)
    scheduler.onFault = (system, error, off) =>
      reports.push(`${system}: ${(error as Error).message}${off ? ' (off)' : ''}`);
  let step = 0;
  let steps = 0;
  scheduler.addFixed({
    name: 'broken',
    phase: 'ai',
    ...(options.critical ? { critical: true } : {}),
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
      onError: (error) => (stoppedBy = error),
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
    stoppedBy: () => stoppedBy,
  };
}

describe('REG-R03: a fault in one system does not end the game', () => {
  it('without a fault every system runs in every step', () => {
    const game = runningGame(() => false);
    game.frames(61);
    expect(game.steps()).toBeGreaterThanOrEqual(59);
    expect(game.reports).toEqual([]);
  });

  it('after a single fault the others go on, and so does the system itself', () => {
    let runs = 0;
    const game = runningGame((step) => {
      runs = step;
      return step === 5;
    });
    game.frames(61);
    expect(game.steps()).toBeGreaterThanOrEqual(59);
    expect(runs).toBe(game.steps());
    expect(game.reports).toEqual(['broken: broken system']);
  });

  it('a system that always fails is switched off and does not fill the log', () => {
    let runs = 0;
    const game = runningGame((step) => {
      runs = step;
      return true;
    });
    game.frames(121);
    expect(game.steps()).toBeGreaterThanOrEqual(119);
    expect(runs).toBe(5);
    expect(game.reports).toEqual(['broken: broken system', 'broken: broken system (off)']);
  });

  it('a rare fault does not add up to a switch-off', () => {
    const game = runningGame((step) => step % 700 === 0);
    game.frames(700 * 8);
    expect(game.reports.length).toBeGreaterThanOrEqual(6);
    expect(game.reports.every((r) => !r.includes('(off)'))).toBe(true);
  });

  it('without physics or the player there is no game: a critical system ends the loop', () => {
    const game = runningGame((step) => step === 5, { critical: true });
    game.frames(61);
    expect(game.stoppedBy()).toEqual(new Error('broken system'));
    expect(game.steps()).toBe(4);
  });

  it('tests and development stop at the first fault', () => {
    const game = runningGame((step) => step === 5, { contained: false });
    game.frames(61);
    expect(game.stoppedBy()).toEqual(new Error('broken system'));
  });
});
