import { describe, expect, it } from 'vitest';
import { STORY_CHARACTERS } from '../../content/missions/characters';
import { Rng } from '../../core/rng';
import { randomAppearance } from '../rig/appearance';
import { motionStyleFor } from './motion-style';

describe('motion style', () => {
  const rng = new Rng('styles');
  const people = Array.from({ length: 400 }, () => randomAppearance(rng));
  const styles = people.map(motionStyleFor);

  it('is the same for the same person', () => {
    expect(motionStyleFor(people[3])).toEqual(styles[3]);
  });

  it('varies between people within human ranges', () => {
    const swings = styles.map((s) => s.armSwing);
    expect(Math.min(...swings)).toBeGreaterThanOrEqual(0.5);
    expect(Math.max(...swings)).toBeLessThanOrEqual(1.45);
    expect(Math.max(...swings) - Math.min(...swings)).toBeGreaterThan(0.4);
    for (const s of styles) {
      expect(s.stoop).toBeGreaterThanOrEqual(-3);
      expect(s.stoop).toBeLessThanOrEqual(16);
      expect(s.breathRate).toBeGreaterThanOrEqual(10);
      expect(s.breathRate).toBeLessThanOrEqual(22);
    }
    const habits = new Set(styles.map((s) => s.idleArms));
    expect(habits.size).toBe(4);
  });

  it('rounds the backs of the elderly and keeps hands out of skirts', () => {
    const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
    const old = styles.filter((_, i) => (people[i].age ?? 0) > 0.8).map((s) => s.stoop);
    const young = styles.filter((_, i) => (people[i].age ?? 0) < 0.3).map((s) => s.stoop);
    expect(old.length).toBeGreaterThan(5);
    expect(mean(old)).toBeGreaterThan(mean(young) + 4);
    styles.forEach((s, i) => {
      if (people[i].bottomStyle === 'skirt') expect(s.idleArms).not.toBe('pockets');
    });
  });

  it('gives authored looks without a seed their own style', () => {
    const story = STORY_CHARACTERS.flatMap((c) => (c.look ? [c.look] : []));
    const seeds = new Set(story.map((look) => motionStyleFor(look).seed));
    expect(seeds.size).toBe(story.length);
  });
});
