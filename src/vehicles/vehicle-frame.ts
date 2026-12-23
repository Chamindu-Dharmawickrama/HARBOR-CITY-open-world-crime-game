import * as THREE from 'three';
import type { VehicleInstance } from './vehicle-manager';

const turn = new THREE.Quaternion();
const at = new THREE.Vector3();

function read(v: VehicleInstance): void {
  const { body } = v.sim;
  const q = body.rotation();
  turn.set(q.x, q.y, q.z, q.w);
  at.copy(body.translation());
}

/** From the axes of a vehicle into the world, with the vehicle where the simulation has it (in place). */
export function toWorld(v: VehicleInstance, point: THREE.Vector3): THREE.Vector3 {
  read(v);
  return point.applyQuaternion(turn).add(at);
}

/** From the world into the axes of a vehicle (in place). */
export function toVehicle(v: VehicleInstance, point: THREE.Vector3): THREE.Vector3 {
  read(v);
  return point.sub(at).applyQuaternion(turn.invert());
}
