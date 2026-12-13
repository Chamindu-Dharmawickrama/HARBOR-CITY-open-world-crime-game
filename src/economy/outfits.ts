import type { BottomStyle, CharacterAppearance, HairStyle, TopStyle } from '../characters/rig/appearance';

/** A Threadline outfit: clothing over the player's own body, skin and hair colour. */
export interface OutfitDef {
  /** '' is the clothes the player arrives in. */
  readonly id: string;
  readonly name: string;
  readonly price: number;
  readonly top: number;
  readonly topStyle: TopStyle;
  readonly bottom: number;
  readonly bottomStyle: BottomStyle;
  readonly shoes: number;
  /** A cap (or another hair style) comes with some outfits. */
  readonly hairStyle?: HairStyle;
}

/** The player's look in an outfit (body, skin and hair colour stay). */
export function dress(base: CharacterAppearance, outfit: OutfitDef): CharacterAppearance {
  return {
    ...base,
    top: outfit.top,
    topStyle: outfit.topStyle,
    bottom: outfit.bottom,
    bottomStyle: outfit.bottomStyle,
    shoes: outfit.shoes,
    hairStyle: outfit.hairStyle ?? base.hairStyle,
  };
}
