import type { RigidBody } from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { headingOf } from '../../core/attitude';
import { smoothstep } from '../../core/math';
import type { Pose } from './pose';
import { sitIn, type SeatRoom } from './sitting';

/**
 * Seat placement while getting in, sitting in and getting out of a vehicle (filled in by the
 * vehicle layer). The character is placed in `anchor`'s frame, blending from the door stand
 * point (blend 0) to the seat (blend 1).
 */
export interface SeatOverride {
  /** What the seat hangs on in the picture, and the body of the vehicle in the simulation. */
  anchor: THREE.Object3D;
  body: RigidBody | null;
  seat: THREE.Vector3;
  door: THREE.Vector3;
  blend: number;
  clip: 'sitDrive' | 'sitRide' | 'sitPassenger';
  /** What they have to fit in; null: astride, or in the open. */
  room: SeatRoom | null;
  steer: number;
  /** Interior camera: hide the body. */
  hidden: boolean;
}

const upright = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);

/** From this much of the way into the seat somebody is sitting down, not standing any more. */
export const SITS_FROM = 0.2;

/** Fits the animated pose to the seat, the more the further they are in it. */
export function fitToSeat({ room, blend }: SeatOverride, pose: Pose, scale: number): void {
  if (room) sitIn(pose, scale, room, smoothstep(SITS_FROM, 1, blend));
}

/**
 * Where someone in `seat` is and how they are turned: seated they lean with the vehicle, at the door
 * (blend 0) they stand upright, also beside a vehicle that lies on its roof. `simulated`: with the vehicle
 * where the simulation has it, else where it is drawn.
 */
export function placeInSeat(
  seat: SeatOverride,
  simulated: boolean,
  at: THREE.Vector3,
  turn: THREE.Quaternion,
): void {
  const { anchor, body, blend } = seat;
  at.lerpVectors(seat.door, seat.seat, blend);
  if (simulated && body?.isValid()) {
    // The anchor leans within its vehicle (motorbikes).
    anchor.updateMatrix();
    const q = body.rotation();
    turn.set(q.x, q.y, q.z, q.w);
    at.applyMatrix4(anchor.matrix).applyQuaternion(turn).add(body.translation());
    turn.multiply(anchor.quaternion);
  } else {
    anchor.updateWorldMatrix(true, false);
    at.applyMatrix4(anchor.matrixWorld);
    anchor.getWorldQuaternion(turn);
  }
  if (blend < 1) turn.slerp(upright.setFromAxisAngle(UP, headingOf(turn)), 1 - blend);
}
