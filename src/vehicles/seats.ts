import type { SeatOverride } from '../characters/anim/seat';
import type { NpcCharacter } from '../characters/npc/npc-character';
import type { VehicleInstance } from './vehicle-manager';

/** The driver's seat of a vehicle, and the door beside it. */
export function driverSeat({ view, sim }: VehicleInstance): SeatOverride {
  const { doors, seat } = view.model;
  return {
    anchor: view.mesh,
    body: sim.body,
    seat: seat.clone(),
    door: (doors.find((d) => d.front && d.side > 0)?.stand ?? seat).clone(),
    blend: 1,
    clip: 'sitDrive',
    steer: 0,
    hidden: false,
  };
}

/** Puts somebody at the wheel. */
export function seatDriver(v: VehicleInstance, npc: NpcCharacter): void {
  npc.sit(driverSeat(v), v.id);
  v.occupant = npc;
  v.driver = 'npc';
}
