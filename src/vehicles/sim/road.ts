import type { Collider } from '@dimforge/rapier3d-compat';
import type { SurfaceDef } from '../../world/surface-def';

/** What there is to drive on. */
export interface Road {
  /** 0 (dry) … 1 (soaked). */
  readonly wetness: number;
  /** What a wheel touches at a point of the ground; `on`: the collider it stands on. */
  under(x: number, y: number, z: number, on: Collider | null): SurfaceDef;
}

/** Hard, dry and even. */
export const PLAIN: SurfaceDef = { dry: 1, wet: 1, drag: 0, bumps: 0, mark: 'none', dust: 0, sound: 'hard' };

/** Full grip everywhere: a world without a map of its ground (test yards, the playground). */
export const PLAIN_ROAD: Road = { wetness: 0, under: () => PLAIN };
