import type { SeatOverride } from '../characters/anim/seat';
import { USUAL_SEAT, type SeatRoom } from '../characters/anim/sitting';
import type { NpcCharacter } from '../characters/npc/npc-character';
import type { VehicleModel } from './body/vehicle-mesh';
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
    room: view.model.room,
    steer: 0,
    hidden: false,
  };
}

/** Ankles ahead of the pelvis, beside the driver and behind the front seats (m). */
const LEGROOM = { front: 0.68, rear: 0.42 } as const;

/** What a passenger has to fit in: the front seats are alike, those behind them have an ordinary height. */
export function passengerRoom({ room }: VehicleModel, front: boolean): SeatRoom | null {
  if (!room) return null;
  const seat = front ? { legs: LEGROOM.front } : { legs: LEGROOM.rear, hips: USUAL_SEAT.hips, lean: 0 };
  return { ...room, wheel: null, ...seat };
}

/** Puts somebody at the wheel. */
export function seatDriver(v: VehicleInstance, npc: NpcCharacter): void {
  npc.sit(driverSeat(v), v.id);
  v.occupant = npc;
  v.driver = 'npc';
}
