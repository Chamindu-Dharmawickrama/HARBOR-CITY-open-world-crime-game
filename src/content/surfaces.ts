import type { SurfaceDef, SurfaceTable } from '../world/surface-def';

/**
 * The ground of the city. Grip is set by braking distance: from 100 km/h a sedan needs about 35 % more on
 * wet asphalt and 80 % more on dry grass (`handling.int.test.ts` holds it to that).
 */
const ASPHALT: SurfaceDef = {
  dry: 1,
  wet: 0.74,
  drag: 0,
  bumps: 0,
  mark: 'rubber',
  dust: 0,
  sound: 'hard',
};

export const SURFACES: SurfaceTable = {
  asphalt: ASPHALT,
  lot: ASPHALT,
  tunnel: ASPHALT,
  concrete: { ...ASPHALT, wet: 0.76 },
  seawall: { ...ASPHALT, wet: 0.76 },
  sidewalk: { ...ASPHALT, wet: 0.72 },
  // Smooth slabs.
  plaza: { ...ASPHALT, wet: 0.68 },
  steel: { ...ASPHALT, dry: 0.85, wet: 0.5, mark: 'none', sound: 'metal' },
  grass: { dry: 0.55, wet: 0.42, drag: 0.045, bumps: 0.02, mark: 'furrow', dust: 0.2, sound: 'grass' },
  gravel: { dry: 0.62, wet: 0.56, drag: 0.035, bumps: 0.012, mark: 'furrow', dust: 1, sound: 'gravel' },
  seabed: { dry: 0.5, wet: 0.5, drag: 0.15, bumps: 0.03, mark: 'none', dust: 0, sound: 'grass' },
};
