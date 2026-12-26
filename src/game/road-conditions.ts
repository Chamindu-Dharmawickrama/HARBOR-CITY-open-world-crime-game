import type { Collider } from '@dimforge/rapier3d-compat';
import { SURFACES } from '../content/surfaces';
import type { WeatherState } from '../core/weather';
import type { Contacts } from '../physics/contacts';
import type { Road } from '../vehicles/sim/road';
import { SEA_FLOOR } from '../world/gen/islands';
import { GroundSurface, type GroundSurfaceName } from '../world/gen/types';
import type { SurfaceDef } from '../world/surface-def';

/** The table by code (`GroundSurface`). */
const BY_CODE: readonly SurfaceDef[] = Object.entries(GroundSurface)
  .sort(([, a], [, b]) => a - b)
  .map(([name]) => SURFACES[name as GroundSurfaceName]);

/** Row of the table for a code from `SurfaceIndex.underfoot` (−1: beyond the shore, so on a pier or a deck). */
export function surfaceOf(code: number): SurfaceDef {
  return BY_CODE[code] ?? SURFACES.concrete;
}

/** This close to the depth of the harbour a wheel stands on its bed (m). */
const ON_BED = 1;

/** What the vehicles of the game drive on: the map says what lies where, the weather how wet it is. */
export class GameRoad implements Road {
  constructor(
    /** Code of the surface at a point (`SurfaceIndex.underfoot`). */
    private readonly surfaceAt: (x: number, y: number, z: number) => number,
    private readonly weather: Pick<WeatherState, 'wetness'>,
    private readonly contacts: Contacts,
  ) {}

  get wetness(): number {
    return this.weather.wetness;
  }

  under(x: number, y: number, z: number, on: Collider | null): SurfaceDef {
    // On top of another vehicle.
    if (on && this.contacts.thingOf(on.handle)?.kind === 'vehicle') return SURFACES.steel;
    if (y < SEA_FLOOR + ON_BED) return SURFACES.seabed;
    return surfaceOf(this.surfaceAt(x, y, z));
  }
}
