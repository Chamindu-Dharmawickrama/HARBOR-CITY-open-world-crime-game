import { describe, expect, it } from 'vitest';
import { createHarm, HARM, harmFrom, mendHarm, powerLeft, stepHarm, wheelBend, zoneDamage } from './harm';

const run = (h: ReturnType<typeof createHarm>, seconds: number, running = true, story = false): void => {
  for (let i = 0; i < seconds * 60; i++) stepHarm(h, running, story, 1 / 60);
};

describe('damage by zone', () => {
  it('a push damages the side it comes from, a slanting one both', () => {
    const h = createHarm();
    harmFrom(h, 0, 0, -1, 0.5);
    expect(h).toMatchObject({ front: 0.5, rear: 0, left: 0, right: 0, roof: 0 });
    harmFrom(h, -0.6, 0, 0.8, 1);
    expect(h).toMatchObject({ front: 0.5, rear: 0.8, left: 0.6, right: 0 });
    harmFrom(h, 0, -1, 0, 2);
    expect(h.roof).toBe(1);
    // From below: none of them.
    harmFrom(h, 0, 1, 0, 1);
    expect(h).toMatchObject({ front: 0.5, rear: 0.8, left: 0.6, right: 0, roof: 1 });
  });

  it('grows with the blow', () => {
    expect(zoneDamage(10)).toBe(0);
    expect(zoneDamage(50)).toBeGreaterThan(zoneDamage(30));
    expect(zoneDamage(200)).toBe(1);
    expect(wheelBend(HARM.bendFrom)).toBe(0);
    expect(wheelBend(HARM.bendFull)).toBe(1);
  });

  it('a small dent in front leaks nothing; a ruined one empties the radiator, and a running engine boils', () => {
    const small = createHarm();
    small.front = HARM.leakFrom;
    run(small, 300);
    expect(small).toMatchObject({ coolant: 1, heat: 0 });
    const ruined = createHarm();
    ruined.front = 1;
    run(ruined, HARM.coolantLasts * 0.5);
    expect(ruined.heat).toBe(0);
    run(ruined, HARM.coolantLasts * 0.5 + 90);
    expect(ruined.coolant).toBe(0);
    expect(ruined.heat).toBeGreaterThan(0.95);
    // Switched off it cools down.
    run(ruined, 600, false);
    expect(ruined.heat).toBe(0);
  });

  it('the tank leaks after a hard hit on the rear only, and not at once', () => {
    const h = createHarm();
    h.rear = HARM.tankFrom;
    run(h, 300);
    expect(h.fuel).toBe(1);
    h.rear = 1;
    run(h, HARM.fuelLasts - 5);
    expect(h.fuel).toBeGreaterThan(0);
    run(h, 10);
    expect(h.fuel).toBe(0);
  });

  it('story cars leak nothing', () => {
    const h = createHarm();
    h.front = h.rear = 1;
    run(h, 600, true, true);
    expect(h).toMatchObject({ coolant: 1, fuel: 1, heat: 0 });
  });

  it('power: whole, worn, boiling', () => {
    expect(powerLeft(1, 0, 0.4, 0.15)).toBe(1);
    expect(powerLeft(0.4, 0, 0.4, 0.15)).toBe(1);
    expect(powerLeft(0.15, 0, 0.4, 0.15)).toBeCloseTo(HARM.wornPower);
    expect(powerLeft(1, 1, 0.4, 0.15)).toBeCloseTo(HARM.boilingPower);
  });

  it('mending makes it as new', () => {
    const h = createHarm();
    h.front = h.heat = 1;
    h.fuel = 0;
    h.lamps[2] = 1;
    h.tyres[1] = 40;
    mendHarm(h);
    expect(h).toEqual(createHarm());
  });
});
