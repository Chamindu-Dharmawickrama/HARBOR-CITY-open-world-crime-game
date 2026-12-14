import { Rng } from '../../core/rng';
import type { BodyParams } from './skeleton-def';

export type HairStyle = 'short' | 'long' | 'bald' | 'cap' | 'buzz' | 'ponytail' | 'bun' | 'curly' | 'bob';
export type TopStyle = 'tee' | 'longsleeve' | 'jacket' | 'hoodie' | 'shirt';
export type BottomStyle = 'trousers' | 'shorts' | 'skirt';
export type FacialHair = 'none' | 'stubble' | 'beard' | 'moustache';

/** Everything that makes one character look different from another (all procedural). */
export interface CharacterAppearance {
  body: BodyParams;
  skin: number;
  hair: number;
  hairStyle: HairStyle;
  top: number;
  topStyle: TopStyle;
  bottom: number;
  bottomStyle: BottomStyle;
  shoes: number;
  /**
   * Individual seed 0..1: face shape, eye colour, and the person's gait and idle habits.
   * Absent = 0.5.
   */
  seed?: number;
  facialHair?: FacialHair;
  /** 0 young adult … 1 elderly: greying hair, a lower head and shorter steps. Absent = 0.2. */
  age?: number;
  /** The shirt under an open jacket or shirt collar (absent: off-white). */
  inner?: number;
}

export const SKIN_TONES = [
  0xf3d0b5, 0xeac0a0, 0xe0ac84, 0xd49a70, 0xc68a62, 0xb07650, 0xa66d48, 0x8f5a3a, 0x7d4e32, 0x6a4029,
  0x5a3523, 0x4a2b1d,
] as const;
export const HAIR_COLOURS = [
  0x14100d, 0x1b1410, 0x2c1d13, 0x3b2516, 0x553620, 0x6a4325, 0x8a5a30, 0xa77b44, 0xcfae78, 0x9a4a26,
] as const;
export const GREY_HAIR = [0x8c8c8c, 0xa8a6a2, 0xc9c7c2, 0x6e6c6a] as const;
export const TOP_COLOURS = [
  0x2f4f6f, 0x8c2d2d, 0xd9d4c7, 0x2d5a3c, 0x3a3a3f, 0xc48a2c, 0x5b3f7a, 0x1f6f78, 0xe8e2d0, 0x6b2f3f,
  0x23262e, 0x7a8a99, 0xa63d3d, 0x3f5e8c, 0x8a7a5c, 0x50604a, 0xb8b2a6, 0x1d3a5f,
] as const;
export const BOTTOM_COLOURS = [
  0x23262e, 0x3d4a5e, 0x5a4a36, 0x2e3b2c, 0x6f6c66, 0x1d2a45, 0x2b3a55, 0x4a5568, 0x8a7d66, 0x1a1a1c,
] as const;
export const SHOE_COLOURS = [0x141414, 0x4a3122, 0xe6e6e6, 0x6b1f1f, 0x2a2f3a, 0x7a6a58, 0xd8d2c4] as const;
export const INNER_COLOURS = [0xe8e4dc, 0xd6d6d6, 0x1c1c1e, 0x3a3f4a, 0x9ab0c8] as const;

/** The player: a fixed, readable look (dark jacket, jeans) so they stand out from crowds. */
export const PLAYER_APPEARANCE: CharacterAppearance = {
  body: { height: 1.8, build: 1.02 },
  skin: 0xc68a62,
  hair: 0x1b1410,
  hairStyle: 'short',
  top: 0x2b3442,
  topStyle: 'jacket',
  bottom: 0x3d4a5e,
  bottomStyle: 'trousers',
  shoes: 0x141414,
  seed: 0.37,
  inner: 0xd9d4c7,
  age: 0.15,
};

/** Multiplies a 0xRRGGBB colour by k (clamped), for small per-person shade variation. */
export function shadeColour(hex: number, k: number): number {
  const r = Math.min(255, Math.round(((hex >> 16) & 255) * k));
  const g = Math.min(255, Math.round(((hex >> 8) & 255) * k));
  const b = Math.min(255, Math.round((hex & 255) * k));
  return (r << 16) | (g << 8) | b;
}

function weighted<T>(rng: Rng, options: readonly (readonly [T, number])[]): T {
  return rng.pickWeighted(
    options.map((o) => o[0]),
    options.map((o) => o[1]),
  );
}

/**
 * A random civilian look (pedestrians, drivers, fighters). Takes ONE number from the caller's
 * stream and builds the whole look from a private stream, so looks can change without shifting
 * anything else the caller draws.
 */
export function randomAppearance(rng: Rng): CharacterAppearance {
  const r = new Rng(rng.nextU32());
  const feminine = r.chance(0.5);
  const form = feminine ? r.range(0.85, 1) : r.range(0, 0.12);
  const height = feminine
    ? Math.min(1.84, Math.max(1.52, r.gaussian(1.65, 0.065)))
    : Math.min(1.98, Math.max(1.62, r.gaussian(1.78, 0.07)));
  const build = Math.min(1.3, Math.max(0.84, r.gaussian(1.02, 0.1)));
  const age = Math.min(1, r.next() ** 1.6);
  const greying = age > 0.62 && r.chance((age - 0.55) * 1.6);
  const hairStyle: HairStyle = feminine
    ? weighted(r, [
        ['long', 28],
        ['ponytail', 18],
        ['bun', 11],
        ['bob', 15],
        ['curly', 12],
        ['short', 8],
        ['cap', 5],
      ] as const)
    : weighted(r, [
        ['short', 36],
        ['buzz', 18],
        ['bald', 4 + age * 26],
        ['curly', 10],
        ['cap', 13],
        ['long', 4],
        ['ponytail', 3],
      ] as const);
  const facialHair: FacialHair = feminine
    ? 'none'
    : weighted(r, [
        ['none', 45],
        ['stubble', 30],
        ['beard', 15],
        ['moustache', 6],
      ] as const);
  const topStyle: TopStyle = weighted(r, [
    ['tee', 34],
    ['longsleeve', 20],
    ['jacket', 20],
    ['hoodie', 14],
    ['shirt', 12],
  ] as const);
  const bottomStyle: BottomStyle =
    feminine && r.chance(0.24) ? 'skirt' : r.chance(0.15) ? 'shorts' : 'trousers';
  return {
    body: { height, build, form },
    skin: shadeColour(r.pick(SKIN_TONES), r.range(0.96, 1.04)),
    hair: greying ? r.pick(GREY_HAIR) : r.pick(HAIR_COLOURS),
    hairStyle,
    top: shadeColour(r.pick(TOP_COLOURS), r.range(0.88, 1.08)),
    topStyle,
    bottom: shadeColour(r.pick(BOTTOM_COLOURS), r.range(0.9, 1.08)),
    bottomStyle,
    shoes: r.pick(SHOE_COLOURS),
    seed: r.next(),
    facialHair,
    age,
    inner: r.pick(INNER_COLOURS),
  };
}
