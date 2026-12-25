import { Rng } from '../../core/rng';
import type { CharacterAppearance } from '../rig/appearance';

/** What a person does with their arms while standing still. */
export type IdleArms = 'hang' | 'pockets' | 'behind' | 'folded';

/**
 * How one person carries themselves: posture, arm swing and idle habits, layered on the shared
 * gaits and stances by the animator. Derived from the appearance (age, build, the personal seed),
 * so the same person always moves the same way.
 */
export interface MotionStyle {
  /** Arm swing relative to the gait (reserved ≈ 0.55 … loose ≈ 1.4). */
  armSwing: number;
  /** Extra arm abduction (deg; a heavy build holds the arms off the body) and elbow bend (deg). */
  armOut: number;
  elbow: number;
  /** Upper-back stoop (deg forward) and head carried forward (deg; the gaze stays level). */
  stoop: number;
  headForward: number;
  /** Shoulders rolled forward (deg; negative = held back). */
  shoulders: number;
  /** Breaths per minute at rest and the depth of a breath (deg of chest motion). */
  breathRate: number;
  breathDepth: number;
  /** Mean seconds between weight shifts while standing. */
  shiftEvery: number;
  /** How readily the person glances at someone nearby (0..1). */
  curiosity: number;
  idleArms: IdleArms;
  /** Personal seed (idle timing, glances). */
  seed: number;
}

export const NEUTRAL_STYLE: MotionStyle = {
  armSwing: 1,
  armOut: 0,
  elbow: 0,
  stoop: 0,
  headForward: 0,
  shoulders: 0,
  breathRate: 14,
  breathDepth: 0.8,
  shiftEvery: 9,
  curiosity: 0.5,
  idleArms: 'hang',
  seed: 0.5,
};

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** The motion style of the person with this appearance (deterministic). */
export function motionStyleFor(appearance: CharacterAppearance): MotionStyle {
  const seed = personalSeed(appearance);
  const r = new Rng(`motion:${Math.round(seed * 0xffffffff)}`);
  const age = appearance.age ?? 0.2;
  const build = appearance.body.build;
  // Elderly: a rounded back, the head forward, a smaller swing, quicker shallower breaths.
  const old = clamp((age - 0.55) / 0.45, 0, 1);
  const heavy = clamp((build - 1.05) / 0.25, 0, 1);
  const pockets = appearance.bottomStyle !== 'skirt';
  const idleArms = pick<IdleArms>(r, [
    ['hang', 44],
    ['pockets', pockets ? 20 : 0],
    ['behind', 8 + old * 30],
    ['folded', 18],
  ]);
  return {
    armSwing: clamp(r.gaussian(1, 0.17) * (1 - 0.35 * old) * (1 - 0.12 * heavy), 0.5, 1.45),
    // A flared skirt keeps the hands off it.
    armOut: clamp(r.gaussian(0, 1.5) + heavy * 6 + (pockets ? 0 : 5), -2, 12),
    elbow: clamp(r.gaussian(2, 3) + old * 6, -2, 14),
    stoop: clamp(r.gaussian(1, 2.2) + old * 9, -3, 16),
    headForward: clamp(r.gaussian(1.5, 2.5) + old * 7, -3, 14),
    shoulders: clamp(r.gaussian(0, 3.5) + old * 3, -6, 9),
    breathRate: clamp(r.gaussian(14, 2) + old * 3 + heavy * 2, 10, 22),
    breathDepth: clamp(r.gaussian(0.8, 0.15) * (1 + 0.3 * heavy), 0.4, 1.4),
    shiftEvery: clamp(r.gaussian(9, 3) * (1 + 0.5 * old), 4, 20),
    curiosity: clamp(r.next() * (1 - 0.3 * old) + 0.15, 0, 1),
    idleArms,
    seed,
  };
}

/** What makes a person this person (0..1): how they move and what they are like follow from it. */
export function personalSeed(appearance: CharacterAppearance): number {
  return appearance.seed ?? lookSeed(appearance);
}

/** A stable seed for a look authored without one (story characters): from its colours and size. */
function lookSeed(a: CharacterAppearance): number {
  let h = 2166136261;
  for (const v of [a.skin, a.hair, a.top, a.bottom, a.shoes, Math.round(a.body.height * 1000)]) {
    h = Math.imul(h ^ (v >>> 0), 16777619) >>> 0;
  }
  return h / 4294967296;
}

function pick<T>(r: Rng, options: readonly (readonly [T, number])[]): T {
  let total = 0;
  for (const [, w] of options) total += w;
  let x = r.next() * total;
  for (const [value, w] of options) {
    x -= w;
    if (x < 0) return value;
  }
  return options[0][0];
}
