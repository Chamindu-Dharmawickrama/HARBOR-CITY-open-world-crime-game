import * as THREE from 'three';
import { headingOf } from '../../core/attitude';

const upright = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);

/**
 * Turns someone getting in or out: seated they lean with the vehicle (`q`, in and out), at the door
 * (blend 0) they stand upright — also beside a vehicle that lies on its roof.
 */
export function standFromSeat(q: THREE.Quaternion, blend: number): THREE.Quaternion {
  if (blend >= 1) return q;
  upright.setFromAxisAngle(UP, headingOf(q));
  return q.slerp(upright, 1 - blend);
}
