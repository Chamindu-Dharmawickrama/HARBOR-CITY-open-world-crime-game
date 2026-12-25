import { describe, expect, it } from 'vitest';
import { INJURY, Injury } from './injury';

/** Seconds until they walk normally again. */
function limpsFor(injury: Injury): number {
  let t = 0;
  while (injury.limp !== 0 && t < 200) {
    injury.step(0.1);
    t += 0.1;
  }
  return t;
}

describe('Injury', () => {
  it('a bullet in a leg makes them limp on that side for a while, a harder blow for longer', () => {
    const light = new Injury();
    light.blow('legL', 0.1);
    expect(light.limp).toBe(1);
    const hard = new Injury();
    hard.blow('legR', 0.3);
    expect(hard.limp).toBe(-1);
    const [a, b] = [limpsFor(light), limpsFor(hard)];
    expect(a).toBeGreaterThan(20);
    expect(b).toBeGreaterThan(a);
    expect(b).toBeLessThan(60);
  });

  it('a punch, or a bullet elsewhere, does not', () => {
    const injury = new Injury();
    injury.blow('legL', 0.05);
    injury.blow('torso', 0.4);
    expect(injury.limp).toBe(0);
    expect(injury.slowed(5)).toBe(5);
  });

  it('spares the worse leg, and nobody runs on it', () => {
    const injury = new Injury();
    injury.blow('legL', 0.1);
    injury.blow('legR', 0.3);
    expect(injury.limp).toBe(-1);
    expect(injury.slowed(1.4)).toBeLessThan(1.1);
    expect(injury.slowed(1.4)).toBeGreaterThan(0.6);
    expect(injury.slowed(7.2)).toBeLessThan(INJURY.top);
  });

  it('does not get better while they lie there, and leaves a limp behind', () => {
    const injury = new Injury();
    injury.severe = true;
    injury.step(100);
    injury.recover();
    expect(injury.severe).toBe(false);
    expect(limpsFor(injury)).toBeGreaterThan(20);
  });
});
