import { describe, expect, it } from 'vitest';
import { ARREST, ArrestMeter, arrestContact, arrestPenalty, deathPenalty, emptyArrestInput } from './arrest';
import { resprayOutcome } from './fresh-coat';
import { overStrip, type SpikeStrip } from './spike-strips';

describe('CUFFED rules', () => {
  it('on foot: slow and next to an officer under arrest orders, or down near any officer', () => {
    const a = emptyArrestInput();
    a.officer = 1.2;
    a.orders = true;
    a.speed = 0.5;
    expect(arrestContact(a)).toBe(true);
    a.speed = 5;
    expect(arrestContact(a)).toBe(false);
    a.orders = false;
    a.speed = 0;
    expect(arrestContact(a)).toBe(false);
    a.down = true;
    expect(arrestContact(a)).toBe(true);
    a.officer = ARREST.footReach + 0.5;
    expect(arrestContact(a)).toBe(false);
  });

  it('in a vehicle: stopped with an officer at the door, or disabled', () => {
    const a = emptyArrestInput();
    a.onFoot = false;
    a.door = 1;
    a.orders = true;
    a.speed = 0.3;
    expect(arrestContact(a)).toBe(true);
    a.speed = 8;
    expect(arrestContact(a)).toBe(false);
    a.orders = false;
    a.disabled = true;
    expect(arrestContact(a)).toBe(true);
    a.door = 9;
    expect(arrestContact(a)).toBe(false);
  });

  it('the meter fills on contact, drains without it and resets when it fires', () => {
    const m = new ArrestMeter();
    const a = emptyArrestInput();
    a.officer = 1;
    a.orders = true;
    let cuffed = false;
    let t = 0;
    for (; t < 5 && !cuffed; t += 1 / 60) cuffed = m.step(1 / 60, a);
    expect(cuffed).toBe(true);
    expect(t).toBeGreaterThan(ARREST.footTime - 0.05);
    expect(t).toBeLessThan(ARREST.footTime + 0.1);
    expect(m.progress).toBe(0);
    for (let i = 0; i < 30; i++) m.step(1 / 60, a);
    a.officer = 10;
    for (let i = 0; i < 120; i++) m.step(1 / 60, a);
    expect(m.progress).toBe(0);
  });

  it('penalties: a fine by level (never more than the player has), a medical bill and lost armour', () => {
    expect(arrestPenalty(3, 150, 1000)).toEqual({ charge: 450, loseWeapons: true, loseArmor: false });
    expect(arrestPenalty(0, 150, 1000).charge).toBe(150);
    expect(arrestPenalty(6, 150, 200).charge).toBe(200);
    expect(deathPenalty(250, 1000)).toEqual({ charge: 250, loseWeapons: false, loseArmor: true });
    expect(deathPenalty(250, 0).charge).toBe(0);
  });
});

describe('Fresh Coat', () => {
  it('clears the heat only when nobody saw the player pull in, and always costs the fee', () => {
    expect(resprayOutcome(3, false, 500, 200)).toBe('cleared');
    expect(resprayOutcome(3, true, 500, 200)).toBe('seen');
    expect(resprayOutcome(3, false, 100, 200)).toBe('broke');
    expect(resprayOutcome(0, false, 500, 200)).toBe('resprayed');
    expect(resprayOutcome(0, true, 500, 200)).toBe('resprayed');
  });
});

describe('spike strips', () => {
  const strip: SpikeStrip = {
    id: 1,
    x: 10,
    y: 0,
    z: 0,
    ax: 1,
    az: 0,
    halfLength: 4,
    halfWidth: 0.32,
    bursts: 0,
    age: 0,
  };

  it('a wheel centre over the strip counts; beside it, past it or far above it does not', () => {
    const r = 0.33;
    expect(overStrip(strip, 10, r, 0, r)).toBe(true);
    expect(overStrip(strip, 13.5, r, 0.3, r)).toBe(true);
    expect(overStrip(strip, 15, r, 0, r)).toBe(false);
    expect(overStrip(strip, 10, r, 0.8, r)).toBe(false);
    expect(overStrip(strip, 10, r + 3, 0, r)).toBe(false);
  });
});
