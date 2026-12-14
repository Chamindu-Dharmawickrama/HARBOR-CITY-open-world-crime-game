import type { CharacterAppearance } from '../appearance';
import type { Surface } from './mesh-builder';

/** sRGB colour 0..1. */
export interface Rgb {
  r: number;
  g: number;
  b: number;
}

export function rgb(hex: number): Rgb {
  return { r: ((hex >> 16) & 255) / 255, g: ((hex >> 8) & 255) / 255, b: (hex & 255) / 255 };
}

export function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  return { r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t };
}

export function scaleRgb(a: Rgb, kr: number, kg = kr, kb = kr): Rgb {
  return { r: a.r * kr, g: a.g * kg, b: a.b * kb };
}

/** Perceived lightness 0..1 of an sRGB colour. */
export function lightness(c: Rgb): number {
  return 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
}

export const SURFACES = {
  skin: { rough: 0.5, skin: 1, sheen: 0 },
  lips: { rough: 0.36, skin: 1, sheen: 0 },
  hair: { rough: 0.48, skin: 0, sheen: 0.55 },
  cotton: { rough: 0.9, skin: 0, sheen: 0.7 },
  denim: { rough: 0.86, skin: 0, sheen: 0.45 },
  jacket: { rough: 0.62, skin: 0, sheen: 0.3 },
  knit: { rough: 0.94, skin: 0, sheen: 0.85 },
  leather: { rough: 0.42, skin: 0, sheen: 0.1 },
  rubber: { rough: 0.78, skin: 0, sheen: 0 },
  eye: { rough: 0.1, skin: 0.25, sheen: 0 },
  cornea: { rough: 0.06, skin: 0, sheen: 0 },
} as const satisfies Record<string, Surface>;

const EYE_COLOURS = [0x4a2c18, 0x3a2414, 0x5a3a1e, 0x6a5030, 0x4f6f88, 0x5c7a5a, 0x6c7480, 0x2e1c10] as const;

/** All colours of one character, resolved once. */
export interface CharacterPalette {
  skin: Rgb;
  /** Lighter skin of palms and soles (stronger on darker skin). */
  palm: Rgb;
  lips: Rgb;
  hair: Rgb;
  /** Eyebrows and facial hair (a touch darker than the hair). */
  brow: Rgb;
  top: Rgb;
  /** Cuffs, collars, seams of the top. */
  topTrim: Rgb;
  inner: Rgb;
  bottom: Rgb;
  bottomTrim: Rgb;
  shoes: Rgb;
  sole: Rgb;
  socks: Rgb;
  belt: Rgb;
  iris: Rgb;
  sclera: Rgb;
  topSurface: Surface;
  bottomSurface: Surface;
  shoeSurface: Surface;
}

export function paletteFor(a: CharacterAppearance): CharacterPalette {
  const seed = a.seed ?? 0.5;
  const skin = rgb(a.skin);
  const dark = 1 - lightness(skin);
  const palm = mixRgb(
    skin,
    { r: skin.r * 1.18 + 0.08, g: skin.g * 1.12 + 0.06, b: skin.b * 1.08 + 0.05 },
    dark * 0.75,
  );
  const fem = Math.min(1, Math.max(0, a.body.form ?? 0));
  const lips = scaleRgb(skin, 0.86 - 0.04 * fem, 0.64 - 0.04 * fem, 0.62 - 0.02 * fem);
  const hair = rgb(a.hair);
  const brow = scaleRgb(hair, 0.78);
  const top = rgb(a.top);
  const bottom = rgb(a.bottom);
  const shoes = rgb(a.shoes);
  const sneaker = lightness(shoes) > 0.55 || ((seed * 7.31) % 1 < 0.45 && lightness(shoes) > 0.18);
  const sole = sneaker ? { r: 0.92, g: 0.91, b: 0.88 } : scaleRgb(shoes, 0.55);
  const jeans = bottom.b > bottom.r * 1.15 && bottom.b > 0.2;
  const iris = rgb(EYE_COLOURS[Math.floor(((seed * 13.7) % 1) * (dark > 0.55 ? 3 : EYE_COLOURS.length))]);
  return {
    skin,
    palm,
    lips,
    hair,
    brow,
    top,
    topTrim: scaleRgb(top, 0.82),
    inner: rgb(a.inner ?? 0xe8e4dc),
    bottom,
    bottomTrim: scaleRgb(bottom, 0.8),
    shoes,
    sole,
    socks: (seed * 3.17) % 1 < 0.5 ? { r: 0.88, g: 0.87, b: 0.84 } : { r: 0.12, g: 0.12, b: 0.13 },
    belt: (seed * 5.3) % 1 < 0.5 ? { r: 0.12, g: 0.09, b: 0.07 } : { r: 0.3, g: 0.19, b: 0.11 },
    iris,
    sclera: { r: 0.86, g: 0.83, b: 0.8 },
    topSurface:
      a.topStyle === 'jacket'
        ? lightness(top) < 0.12
          ? SURFACES.leather
          : SURFACES.jacket
        : a.topStyle === 'hoodie'
          ? SURFACES.knit
          : SURFACES.cotton,
    bottomSurface: jeans ? SURFACES.denim : SURFACES.cotton,
    shoeSurface: sneaker ? SURFACES.rubber : SURFACES.leather,
  };
}
