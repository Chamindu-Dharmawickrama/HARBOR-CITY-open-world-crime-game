import type { VehicleDef } from '../vehicle-def';
import { SURFACE, type Surface } from './mesh-writer';

/** Colour + surface of a part. A paint-slot surface multiplies the colour by the vehicle paint. */
export interface Finish {
  readonly colour: number;
  readonly surface: Surface;
}

export type WheelStyle = 'alloy5' | 'alloy10' | 'star' | 'steel' | 'truck';

/** How each part of a body is finished (liveries change doors, roof, stripes). */
export interface PaintScheme {
  body: Finish;
  doors: Finish;
  roof: Finish;
  pillar: Finish;
  bumper: Finish;
  /** Unpainted black plastic: cladding, cowl, seals. */
  trim: Finish;
  blackGloss: Finish;
  chrome: Finish;
  /** Panel gaps (very dark). */
  seam: Finish;
  /** Seat upholstery and dashboard. */
  seat: Finish;
  dash: Finish;
  wheel: WheelStyle;
  rim: Finish;
  caliper: number;
  /** Livery stripe along the sides (colour) or null. */
  stripe: number | null;
}

export const PAINT: Finish = { colour: 0xffffff, surface: SURFACE.paint };
const TRIM: Finish = { colour: 0x1b1c1e, surface: SURFACE.rubberTrim };
const BLACK_GLOSS: Finish = { colour: 0x0c0d0f, surface: SURFACE.gloss };
const CHROME: Finish = { colour: 0xd8dadc, surface: SURFACE.chrome };
const SEAM: Finish = { colour: 0x060606, surface: SURFACE.rubberTrim };
const WHITE_LIVERY: Finish = { colour: 0xf1f1ef, surface: SURFACE.livery };

/** Paint scheme from the vehicle's class and livery. */
export function paintSchemeFor(def: VehicleDef): PaintScheme {
  const sporty = def.class === 'sports' || def.class === 'muscle';
  const work = def.style === 'van' || def.style === 'truck' || def.style === 'bus' || def.style === 'pickup';
  const scheme: PaintScheme = {
    body: PAINT,
    doors: PAINT,
    roof: PAINT,
    pillar: PAINT,
    bumper: work ? { colour: 0x2a2b2d, surface: SURFACE.plastic } : PAINT,
    trim: TRIM,
    blackGloss: BLACK_GLOSS,
    chrome: CHROME,
    seam: SEAM,
    seat: {
      colour: sporty ? 0x161616 : def.class === 'compact' ? 0x3c3d40 : 0x2b2b2d,
      surface: SURFACE.fabric,
    },
    dash: { colour: 0x1c1d20, surface: SURFACE.plastic },
    wheel:
      def.style === 'bus' || def.style === 'truck'
        ? 'truck'
        : def.style === 'van' || def.class === 'taxi'
          ? 'steel'
          : def.style === 'muscle'
            ? 'star'
            : def.class === 'sports'
              ? 'alloy10'
              : 'alloy5',
    rim: {
      colour: def.style === 'muscle' ? 0xe2e4e6 : 0xb4b9bf,
      surface: def.style === 'muscle' ? SURFACE.chrome : SURFACE.alloy,
    },
    caliper: sporty ? 0xc0141b : 0x3a3c40,
    stripe: null,
  };
  switch (def.livery) {
    case 'police':
      scheme.doors = WHITE_LIVERY;
      scheme.roof = WHITE_LIVERY;
      scheme.bumper = { colour: 0x16171a, surface: SURFACE.plastic };
      scheme.wheel = 'steel';
      scheme.rim = { colour: 0x2b2d30, surface: SURFACE.steel };
      break;
    case 'ambulance':
      scheme.stripe = 0xc41a24;
      scheme.bumper = { colour: 0xe8e8e6, surface: SURFACE.plastic };
      break;
    case 'taxi':
      scheme.stripe = 0x111111;
      break;
    case 'swat':
      scheme.stripe = 0x5f6b78;
      scheme.rim = { colour: 0x1d1f22, surface: SURFACE.steel };
      break;
    case 'armored':
      scheme.rim = { colour: 0x2a2d24, surface: SURFACE.steel };
      break;
    case 'none':
      break;
  }
  return scheme;
}
