import { clamp } from '../../core/math';

const TONE = {
  /** Whoever has this much health left is wide awake; at the last bit of it the tone is `least`. */
  awake: 70,
  least: 0.3,
  /** Lying still before getting up (s): wide awake, and with the least tone. */
  shortRest: 0.15,
  longRest: 1.4,
} as const;

/** Muscle tone (0..1) of somebody with this much health: none for the dead, little for the badly hurt. */
export function toneOf(health: number): number {
  return health <= 0 ? 0 : TONE.least + (1 - TONE.least) * clamp(health / TONE.awake, 0, 1);
}

/** How long somebody lies there after a fall before they get up (s). */
export function restAfterFall(tone: number): number {
  const dazed = clamp((1 - tone) / (1 - TONE.least), 0, 1);
  return TONE.shortRest + (TONE.longRest - TONE.shortRest) * dazed;
}
