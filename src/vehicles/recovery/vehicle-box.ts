import type { VehicleDef } from '../vehicle-def';

/** A vehicle as one box in its own frame (+X left, +Y up, +Z forward), wheels included. */
export interface VehicleBox {
  /** Half width, height and length (m). */
  readonly hx: number;
  readonly hy: number;
  readonly hz: number;
  /** Centre above and ahead of the vehicle's origin (between the axles, on the ground). */
  readonly cy: number;
  readonly cz: number;
}

/** Share of a boat's height that is hull (the rest is the open cockpit and its windscreen). */
const BOAT_HULL = 0.55;

export function vehicleBox(def: VehicleDef): VehicleBox {
  if (def.kind === 'boat') {
    const hy = (def.height * BOAT_HULL) / 2;
    return { hx: def.width / 2, hy, hz: def.length / 2, cy: hy, cz: 0 };
  }
  return {
    hx: def.width / 2,
    hy: def.height / 2,
    hz: def.length / 2,
    cy: def.height / 2,
    cz: def.length / 2 - (def.rearOverhang + def.wheelbase / 2),
  };
}
