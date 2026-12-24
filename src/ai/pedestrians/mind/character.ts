import { personalSeed } from '../../../characters/anim/motion-style';
import type { CharacterAppearance } from '../../../characters/rig/appearance';
import { clamp } from '../../../core/math';
import { Rng } from '../../../core/rng';
import { REACTIONS, type Reaction } from './reactions';
import type { Traits } from './traits';

/** A person: their traits and their habits, a small preference for or against each reaction. */
export interface Character {
  readonly traits: Traits;
  readonly habits: Readonly<Record<Reaction, number>>;
}

/** Spread of the traits and of the habits (standard deviations). */
const SPREAD = 0.24;
const HABIT = 0.12;

/** The character of the person with this appearance: the same person is always the same. */
export function characterFor(appearance: CharacterAppearance): Character {
  const rng = new Rng(`traits:${Math.round(personalSeed(appearance) * 0xffffffff)}`);
  const old = clamp(((appearance.age ?? 0.2) - 0.55) / 0.45, 0, 1);
  const trait = (mean: number): number => clamp(rng.gaussian(mean, SPREAD), 0, 1);
  const traits: Traits = {
    nervous: trait(0.5 + 0.1 * old),
    curious: trait(0.5),
    helpful: trait(0.5 + 0.1 * old),
    bold: trait(0.5 - 0.25 * old),
    alert: trait(0.55 - 0.15 * old),
  };
  const habits = {} as Record<Reaction, number>;
  for (const r of REACTIONS) habits[r] = clamp(rng.gaussian(0, HABIT), -2 * HABIT, 2 * HABIT);
  return { traits, habits };
}
