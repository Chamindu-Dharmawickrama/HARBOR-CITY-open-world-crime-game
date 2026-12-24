import { describe, expect, it } from 'vitest';
import { STIMULI } from '../../content/senses';
import { Rng } from '../../core/rng';
import { FORGET_AFTER, Memory, type Impression } from './memory';
import { hears, inView, reactionDelay, Senses, SENSES, type Observer } from './senses';
import { StimulusBoard, type StimulusKind, type StimulusOptions } from './stimulus';

const DT = 1 / 60;

/** People on an open square; `wall` blocks every line of sight that crosses x = 0. */
function square(options: { wall?: boolean; light?: number } = {}) {
  const board = new StimulusBoard(STIMULI);
  const people: Observer[] = [];
  const noticed: { who: Observer; what: Impression; again: boolean; at: number }[] = [];
  let time = 0;
  const senses = new Senses({
    board,
    people,
    clear: (ax, _ay, _az, bx) => options.wall !== true || ax * bx > 0,
    light: () => options.light ?? 1,
    notice: (who, what, again) => noticed.push({ who, what: { ...what }, again, at: time }),
  });
  /** Someone who looks along `gaze` (rad; 0 = +Z). */
  const stand = (x: number, z: number, gaze: number, self = people.length + 1): Observer => {
    const p: Observer = {
      memory: new Memory(),
      rng: new Rng(`observer:${people.length}`),
      pos: { x, y: 0, z },
      gaze,
      self,
      alertness: 0.5,
      awake: true,
    };
    people.push(p);
    return p;
  };
  const run = (seconds: number, each?: () => void): void => {
    for (let i = 0; i < Math.round(seconds * 60); i++) {
      time += DT;
      each?.();
      senses.update(time, DT);
    }
  };
  const raise = (kind: StimulusKind, x: number, z: number, o?: StimulusOptions) =>
    board.raise(kind, x, 0, z, o);
  return { board, people, noticed, senses, stand, run, raise };
}

describe('hearing', () => {
  it('ends with distance, sooner behind a wall', () => {
    const { board } = square();
    const s = board.raise('crash', 0, 0, 0);
    const range = STIMULI.crash.loudness;
    expect(hears(s, range - 1, false)).toBe(true);
    expect(hears(s, range + 1, false)).toBe(false);
    expect(hears(s, range * SENSES.wall - 1, true)).toBe(true);
    expect(hears(s, range * SENSES.wall + 1, true)).toBe(false);
  });
});

describe('seeing', () => {
  const { board } = square();
  const body = board.raise('body', 0, 0, 0);
  const fire = board.raise('fire', 0, 0, 0);

  it('ends with distance', () => {
    expect(inView(body, STIMULI.body.visible - 1, 0, 1)).toBe(true);
    expect(inView(body, STIMULI.body.visible + 1, 0, 1)).toBe(false);
  });

  it('ends behind the back', () => {
    expect(inView(body, 10, SENSES.halfView - 0.05, 1)).toBe(true);
    expect(inView(body, 10, SENSES.halfView + 0.05, 1)).toBe(false);
  });

  it('is shorter in the dark, but not for a fire', () => {
    const d = STIMULI.body.visible * 0.8;
    expect(inView(body, d, 0, 1)).toBe(true);
    expect(inView(body, d, 0, 0)).toBe(false);
    expect(inView(fire, STIMULI.fire.visible * 0.8, 0, 0)).toBe(true);
  });
});

describe('the delay before a reaction', () => {
  it('lies between 0.2 and 1.5 s, and is shorter for what is seen and for the alert', () => {
    const rng = new Rng('delay');
    const mean = (seen: boolean, alertness: number): number => {
      let sum = 0;
      for (let i = 0; i < 1000; i++) {
        const t = reactionDelay(seen, rng.range(1, 150), alertness, rng.next());
        expect(t).toBeGreaterThanOrEqual(0.2);
        expect(t).toBeLessThanOrEqual(1.5);
        sum += t;
      }
      return sum / 1000;
    };
    expect(mean(true, 0.5)).toBeLessThan(mean(false, 0.5) - 0.15);
    expect(mean(true, 1)).toBeLessThan(mean(true, 0));
  });
});

describe('what people notice', () => {
  it('a crash in plain view is seen, one behind a building is only heard', () => {
    const open = square();
    const watcher = open.stand(20, 0, -Math.PI / 2);
    open.raise('crash', 1, 0);
    open.run(1.6);
    expect(watcher.memory.knows('crash', true)).toBe(true);

    const behind = square({ wall: true });
    const listener = behind.stand(-20, 0, Math.PI / 2);
    behind.raise('crash', 1, 0);
    behind.run(1.6);
    expect(listener.memory.knows('crash')).toBe(true);
    expect(listener.memory.knows('crash', true)).toBe(false);
  });

  it('nobody sees what lies behind them, or notices what they do themselves', () => {
    const { stand, raise, run } = square();
    const away = stand(15, 0, Math.PI / 2);
    const doer = stand(1, 5, 0, 77);
    raise('body', 0, 0);
    raise('gun', 0, 0, { source: 77 });
    run(3);
    expect(away.memory.knows('body')).toBe(false);
    expect(doer.memory.knows('gun')).toBe(false);
  });

  it('who heard something sees it after turning round', () => {
    const { stand, raise, run, noticed } = square();
    const p = stand(20, 0, Math.PI / 2) as { gaze: number } & Observer;
    raise('crash', 0, 0);
    run(1.6);
    expect(p.memory.knows('crash', true)).toBe(false);
    p.gaze = -Math.PI / 2;
    run(0.5);
    expect(p.memory.knows('crash', true)).toBe(true);
    expect(noticed.map((n) => n.again)).toEqual([false, true]);
  });

  it('something that goes on, or the next burst of a shooter, is no news', () => {
    const { board, stand, raise, run, noticed } = square();
    stand(15, 0, -Math.PI / 2);
    board.watch(() => raise('fire', 0, 0));
    run(5);
    expect(noticed.filter((n) => n.what.kind === 'fire' && !n.again)).toHaveLength(1);
    for (let i = 0; i < 4; i++) {
      raise('shot', 0, 0, { source: 9 });
      run(3);
    }
    const shots = noticed.filter((n) => n.what.kind === 'shot');
    expect(shots.filter((n) => !n.again)).toHaveLength(1);
    expect(shots.filter((n) => n.again).length).toBeGreaterThanOrEqual(3);
  });

  it('a street of 48 people needs at most 20 lines of sight per step and still notices in time', () => {
    const { people, senses, stand, raise, run, noticed } = square();
    for (let i = 0; i < 48; i++) stand(10 + (i % 8), i / 2 - 12, -Math.PI / 2);
    raise('shot', 0, 0);
    raise('crash', 1, 0);
    run(1.7);
    expect(senses.mostRays).toBeLessThanOrEqual(SENSES.raysPerStep);
    expect(people.every((p) => p.memory.knows('shot') && p.memory.knows('crash', true))).toBe(true);
    // Not all in the same moment.
    expect(new Set(noticed.filter((n) => n.what.kind === 'shot').map((n) => n.at)).size).toBeGreaterThan(15);
  });
});

describe('the memory', () => {
  it('keeps the important things and forgets the old ones', () => {
    const board = new StimulusBoard(STIMULI);
    const memory = new Memory();
    memory.take(board.raise('shot', 0, 0, 0), true, 0, 0).noticed = true;
    for (let i = 1; i < 12; i++) memory.take(board.raise('horn', i * 20, 0, 0), false, i, i).noticed = true;
    expect(memory.knows('shot')).toBe(true);
    memory.fade(FORGET_AFTER + 5);
    expect(memory.knows('shot')).toBe(false);
    expect(memory.knows('horn')).toBe(true);
  });
});
