import { describe, expect, it } from 'vitest';
import { crimeById } from '../content/crimes';
import { levelForHeat, WANTED, WantedState } from './wanted';

const DT = 1 / 60;

function run(w: WantedState, seconds: number, x: number, z: number, hiding = false): number {
  let drops = 0;
  for (let t = 0; t < seconds; t += DT) if (w.step(DT, { x, z, hiding })) drops++;
  return drops;
}

describe('heat levels', () => {
  it('maps heat to levels 0..6 by threshold', () => {
    expect(levelForHeat(0)).toBe(0);
    expect(levelForHeat(1)).toBe(1);
    expect(levelForHeat(99)).toBe(1);
    expect(levelForHeat(100)).toBe(2);
    for (let l = 1; l <= WANTED.maxLevel; l++) expect(levelForHeat(WANTED.thresholds[l])).toBe(l);
    expect(levelForHeat(1e9)).toBe(6);
  });

  it('a witnessed crime adds its heat, at least up to its minimum level', () => {
    const w = new WantedState();
    w.commit(crimeById('assault'), 10, 20, false);
    expect(w.level).toBe(1);
    expect(w.heat).toBe(15);
    expect(w.lastKnown).toEqual({ x: 10, z: 20 });
    expect(w.seen).toBe(false);
    w.commit(crimeById('officerDown'), 0, 0, true);
    expect(w.level).toBeGreaterThanOrEqual(3);
    expect(w.seen).toBe(true);
    expect(w.takeChange()).toMatchObject({ level: w.level, previous: 0 });
    expect(w.takeChange()).toBeNull();
  });

  it('heat keeps climbing with repeated crimes and is capped above level 6', () => {
    const w = new WantedState();
    for (let i = 0; i < 200; i++) w.commit(crimeById('murder'), 0, 0, true);
    expect(w.level).toBe(6);
    expect(w.heat).toBeLessThanOrEqual(WANTED.thresholds[6] + 500);
  });
});

describe('evasion', () => {
  it('does not cool down while the police see the player or inside the search area', () => {
    const w = new WantedState();
    w.force(2);
    w.sighting(0, 0);
    // Seen continuously (a sighting every tick) for a long time.
    for (let t = 0; t < 30; t += DT) {
      w.sighting(0, 0);
      w.step(DT, { x: 0, z: 0, hiding: false });
    }
    expect(w.level).toBe(2);
    // Unseen but still inside the search radius.
    expect(run(w, 60, w.searchRadius * 0.5, 0)).toBe(0);
    expect(w.level).toBe(2);
  });

  it('staying unseen outside the area drops one level per step time', () => {
    const w = new WantedState();
    w.force(3);
    w.sighting(0, 0);
    const far = WANTED.searchRadius[3] + 10;
    run(w, WANTED.sightMemory + 0.05, far, 0);
    run(w, WANTED.stepTime[3] - 0.5, far, 0);
    expect(w.level).toBe(3);
    run(w, 1, far, 0);
    expect(w.level).toBe(2);
    expect(w.heat).toBe(WANTED.thresholds[2]);
    run(w, WANTED.stepTime[2] + 0.2, far, 0);
    run(w, WANTED.stepTime[1] + 0.2, far, 0);
    expect(w.level).toBe(0);
  });

  it('hiding speeds it up outside and lets it run slowly inside the area', () => {
    const plain = new WantedState();
    const hidden = new WantedState();
    for (const w of [plain, hidden]) {
      w.force(2);
      w.sighting(0, 0);
    }
    const far = WANTED.searchRadius[2] + 5;
    const t = WANTED.sightMemory + WANTED.stepTime[2] / WANTED.hideRate + 0.5;
    run(plain, t, far, 0);
    run(hidden, t, far, 0, true);
    expect(plain.level).toBe(2);
    expect(hidden.level).toBe(1);
    // Inside: only hiding makes progress.
    const inside = new WantedState();
    inside.force(1);
    inside.sighting(0, 0);
    run(inside, WANTED.stepTime[1] / WANTED.hideInsideRate + 1, 5, 5, true);
    expect(inside.level).toBe(0);
  });

  it('switching vehicles unseen is worth part of a step; a new sighting resets the clock', () => {
    const w = new WantedState();
    w.force(2);
    w.sighting(0, 0);
    run(w, 1, 500, 0);
    const before = w.evade;
    w.switchedUnseen();
    expect(w.evade).toBeCloseTo(before + WANTED.stepTime[2] * WANTED.switchBonus, 5);
    w.sighting(500, 0);
    expect(w.evade).toBe(0);
    // Seen right now: switching does nothing.
    w.switchedUnseen();
    expect(w.evade).toBe(0);
  });

  it('clear() zeroes everything', () => {
    const w = new WantedState();
    w.commit(crimeById('shooting'), 0, 0, true);
    w.clear('arrested');
    expect(w.level).toBe(0);
    expect(w.heat).toBe(0);
    expect(w.seen).toBe(false);
    expect(w.takeChange()).toMatchObject({ level: 0, reason: 'arrested' });
  });
});
