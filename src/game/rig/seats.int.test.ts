import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import type { NpcCharacter } from '../../characters/npc/npc-character';
import { randomAppearance } from '../../characters/rig/appearance';
import { buildNearDetail } from '../../characters/rig/character-mesh';
import { BONE_INDEX } from '../../characters/rig/skeleton-def';
import { VEHICLES } from '../../content/vehicles';
import { Rng } from '../../core/rng';
import { loadRapier, type Rapier } from '../../physics/rapier';
import { driverSeat, passengerRoom } from '../../vehicles/seats';
import type { VehicleInstance } from '../../vehicles/vehicle-manager';
import { CollisionRig } from './collision-rig';

let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

type Place = 'driver' | 'beside' | 'behind';
/** From the driver's row to the seats behind it (m), as in `STAGE.rearSeat`. */
const ROW = 0.95;

const point = new THREE.Vector3();

function sit(rig: CollisionRig, v: VehicleInstance, height: number, place: Place): NpcCharacter {
  const look = randomAppearance(new Rng(5));
  const body = { ...look.body, height, build: 1.02 };
  const npc = rig.vehicles.npcs.spawn({ ...look, body }, 0, 1, 0);
  const seat = driverSeat(v);
  if (place !== 'driver') {
    seat.clip = 'sitPassenger';
    seat.room = passengerRoom(v.view.model, place === 'beside');
    seat.seat.x *= -1;
    if (place === 'behind') seat.seat.z -= ROW;
  }
  npc.sit(seat, v.id);
  rig.run(0.5);
  buildNearDetail(npc.view.rig);
  npc.poseNow();
  return npc;
}

/** The skin of somebody seated against the car, in m: lowest point over the floor, air above the head, left wrist. */
function fit(v: VehicleInstance, npc: NpcCharacter): { sole: number; air: number; wrist: THREE.Vector3 } {
  const { view } = v;
  view.mesh.updateMatrixWorld(true);
  const toCar = view.mesh.matrixWorld.clone().invert();
  const { mesh, bones } = npc.view.rig;
  mesh.updateWorldMatrix(true, false);
  bones[0].updateMatrixWorld(true);
  toCar.multiply(mesh.matrixWorld);
  const crown = new THREE.Vector3(0, -Infinity, 0);
  let lowest = Infinity;
  for (let i = mesh.geometry.getAttribute('position').count - 1; i >= 0; i--) {
    mesh.getVertexPosition(i, point).applyMatrix4(toCar);
    lowest = Math.min(lowest, point.y);
    if (point.y > crown.y) crown.copy(point);
  }
  // Straight down onto the roof; not onto what is mounted on it.
  const shell = new THREE.Mesh(view.model.geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  const ray = new THREE.Raycaster(new THREE.Vector3(crown.x, 9, crown.z), new THREE.Vector3(0, -1, 0));
  const roof = ray.intersectObject(shell).find((hit) => hit.point.y < v.def.height + 0.03);
  return {
    sole: lowest - view.model.seat.y,
    air: (roof?.point.y ?? -Infinity) - crown.y,
    wrist: npc.view
      .bonePosition(BONE_INDEX.handL, new THREE.Vector3())
      .applyMatrix4(view.mesh.matrixWorld.clone().invert()),
  };
}

const CARS = VEHICLES.filter(({ kind }) => kind !== 'boat' && kind !== 'bike');

describe('REG-V13: people fit in what they sit in', () => {
  // Before: shoes 26 to 33 cm under the cabin floor in every model, heads up to 21 cm through the roof of the low ones.
  it.each(CARS.map((def) => [def.id, def] as const))('%s', (id, def) => {
    const rig = new CollisionRig(rapier, { ground: { kind: 'flat' } });
    const v = rig.park(id, { x: 0, z: 0 });
    const seats: [number, Place][] = [
      [1.55, 'driver'],
      [1.8, 'driver'],
      [1.95, 'driver'],
      [1.93, 'beside'],
    ];
    if (def.doors >= 4 && def.style !== 'bus') seats.push([1.86, 'behind']);
    const wrists: THREE.Vector3[] = [];
    for (const [height, place] of seats) {
      const npc = sit(rig, v, height, place);
      const { sole, air, wrist } = fit(v, npc);
      expect(sole, `${place} ${height}: shoes over the floor`).toBeGreaterThan(-0.04);
      expect(sole, `${place} ${height}: shoes over the floor`).toBeLessThan(0.02);
      expect(air, `${place} ${height}: air above the head`).toBeGreaterThan(0.02);
      if (place === 'driver') wrists.push(wrist);
      rig.vehicles.npcs.remove(npc, 'cleared');
    }
    // Short or tall, their hands are on the steering wheel.
    for (const wrist of wrists) expect(wrist.distanceTo(wrists[1])).toBeLessThan(0.1);
    rig.dispose();
  });
});
