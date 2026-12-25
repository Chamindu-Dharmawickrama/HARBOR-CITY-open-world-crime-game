import type { GroundSurfaceName } from './gen/types';

/** How one kind of ground behaves under wheels and feet (the table: content/surfaces). */
export interface SurfaceDef {
  /** Grip of a tyre as a share of its grip on dry asphalt: in dry weather, and once the ground is soaked. */
  readonly dry: number;
  readonly wet: number;
  /** Soft ground gives way under a wheel: rolling resistance on top of the vehicle's own (share of the load). */
  readonly drag: number;
  /** Height of its bumps, up and down from the middle (m). */
  readonly bumps: number;
  /** What a sliding tyre leaves behind: rubber on it, a furrow in it, or nothing. */
  readonly mark: 'rubber' | 'furrow' | 'none';
  /** How much dust a wheel raises when it is dry, 0..1. */
  readonly dust: number;
  /** What steps and tyres on it sound like. */
  readonly sound: 'hard' | 'grass' | 'gravel' | 'metal';
}

/** All kinds of ground, and the bed of the harbour. */
export type SurfaceTable = Readonly<Record<GroundSurfaceName | 'seabed', SurfaceDef>>;

/** Grip of a tyre on it, 1 on dry asphalt. `wetness` 0 (dry) … 1 (soaked). */
export function gripOn(surface: SurfaceDef, wetness: number): number {
  return surface.dry + (surface.wet - surface.dry) * wetness;
}
