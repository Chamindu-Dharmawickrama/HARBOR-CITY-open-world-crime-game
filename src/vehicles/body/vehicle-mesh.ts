import * as THREE from 'three';
import type { VehicleDef } from '../vehicle-def';
import { writeBike, writeBoat } from './bike-boat-mesh';
import { writeBodyDetails } from './body-details';
import {
  FAR_BODY,
  NEAR_BODY,
  writeGreenhouse,
  writeLowerBody,
  writeUnderside,
  type BodyBones,
} from './body-mesh';
import { bodyShapeFor, type BodyShape } from './body-shape';
import { steeringPose, writeInterior } from './interior-mesh';
import { MeshWriter } from './mesh-writer';
import { paintSchemeFor } from './paint-scheme';
import { writeWheel, type WheelSpot } from './wheel-mesh';

export { VehicleGroup } from './mesh-writer';

/**
 * Bone layout: 0 = body, then doors (left/right per door span), then per wheel a hub (steers and
 * travels) with its spinning wheel, the steering wheel, and (bikes) the fork.
 */
export interface VehicleModel {
  /** Detailed mesh (interior, brakes, lamp internals); `farGeometry` is the distant level. */
  readonly geometry: THREE.BufferGeometry;
  readonly farGeometry: THREE.BufferGeometry;
  /** Local positions of every bone (rest pose) and its parent (−1 for the body). */
  readonly bones: readonly { name: string; x: number; y: number; z: number; parent: number }[];
  readonly doors: readonly DoorInfo[];
  /** Spinning bone per sim wheel (same order as RaycastVehicle.wheels). */
  readonly wheelBones: readonly number[];
  /** Steering/suspension bone per sim wheel (−1: the wheel bone does it, bikes). */
  readonly hubBones: readonly number[];
  readonly forkBone: number;
  /** Steering wheel bone and its column axis (vehicle frame), or null. */
  readonly steering: { bone: number; axis: THREE.Vector3 } | null;
  /** Where the driver sits (local), and where they stand to get in, per door. */
  readonly seat: THREE.Vector3;
  readonly bounds: THREE.Sphere;
}

export interface DoorInfo {
  bone: number;
  /** +1 = left side (+X), −1 = right side. */
  side: 1 | -1;
  front: boolean;
  /** Where a character stands to open this door (local, on the ground). */
  stand: THREE.Vector3;
}

type Bone = VehicleModel['bones'][number];

interface Rig {
  bones: Bone[];
  doors: DoorInfo[];
  bodyBones: BodyBones;
  wheels: WheelSpot[];
  wheelBones: number[];
  hubBones: number[];
  steering: { bone: number; axis: THREE.Vector3 } | null;
  fork: number;
  seat: THREE.Vector3;
}

function addBone(bones: Bone[], name: string, x: number, y: number, z: number, parent: number): number {
  bones.push({ name, x, y, z, parent });
  return bones.length - 1;
}

/** Bones and attachment points of a car body. */
function carRig(def: VehicleDef, shape: BodyShape): Rig {
  const bones: Bone[] = [{ name: 'body', x: 0, y: 0, z: 0, parent: -1 }];
  const doors: DoorInfo[] = [];
  const bodyBones: BodyBones = { doors: [] };
  for (const span of shape.doors) {
    const pair: [number, number] = [0, 0];
    for (const side of [1, -1] as const) {
      const bone = addBone(
        bones,
        `door${side > 0 ? 'L' : 'R'}${span.front ? 'F' : 'R'}`,
        side * (shape.halfWidth + 0.005),
        shape.sill + 0.06,
        span.z1,
        0,
      );
      pair[side > 0 ? 0 : 1] = bone;
      const len = span.z1 - span.z0;
      doors.push({
        bone,
        side,
        front: span.front,
        stand: new THREE.Vector3(side * (def.width / 2 + 0.75), 0, span.z0 + len * 0.45),
      });
    }
    bodyBones.doors.push(pair);
  }
  const wheels: WheelSpot[] = [];
  const wheelBones: number[] = [];
  const hubBones: number[] = [];
  const r = def.wheelRadius;
  for (const [x, z] of [
    [def.track / 2, def.wheelbase / 2],
    [-def.track / 2, def.wheelbase / 2],
    [def.track / 2, -def.wheelbase / 2],
    [-def.track / 2, -def.wheelbase / 2],
  ] as const) {
    const hub = addBone(bones, 'hub', x, r, z, 0);
    const spin = addBone(bones, 'wheel', x, r, z, hub);
    hubBones.push(hub);
    wheelBones.push(spin);
    wheels.push({ x, y: r, z, out: x > 0 ? 1 : -1, spinBone: spin, hubBone: hub, front: z > 0 });
  }
  const pose = steeringPose(shape);
  const steeringBone = addBone(bones, 'steering', pose.x, pose.y, pose.z, 0);
  const axis = new THREE.Vector3(0, Math.sin(pose.tilt), -Math.cos(pose.tilt)).normalize();
  return {
    bones,
    doors,
    bodyBones,
    wheels,
    wheelBones,
    hubBones,
    steering: { bone: steeringBone, axis },
    fork: -1,
    seat: new THREE.Vector3(shape.seat.x, shape.seat.y, shape.seat.z),
  };
}

function carGeometry(def: VehicleDef, shape: BodyShape, rig: Rig, near: boolean): THREE.BufferGeometry {
  const w = new MeshWriter();
  const paint = paintSchemeFor(def);
  const detail = near ? NEAR_BODY : FAR_BODY;
  writeLowerBody(w, def, shape, detail, paint, rig.bodyBones);
  writeGreenhouse(w, shape, detail, paint, rig.bodyBones);
  if (near) writeUnderside(w, def, shape, detail, paint);
  for (const spot of rig.wheels) writeWheel(w, def, paint, spot, near);
  writeBodyDetails({ w, def, s: shape, d: detail, paint, bones: rig.bodyBones, near });
  if (near && rig.steering) writeInterior(w, def, shape, paint, rig.steering.bone);
  return w.toGeometry();
}

function bikeModel(def: VehicleDef): { near: THREE.BufferGeometry; far: THREE.BufferGeometry; rig: Rig } {
  const bones: Bone[] = [{ name: 'body', x: 0, y: 0, z: 0, parent: -1 }];
  const r = def.wheelRadius;
  const half = def.wheelbase / 2;
  const fork = addBone(bones, 'fork', 0, r + 0.62, half - 0.25, 0);
  const front = addBone(bones, 'wheel', 0, r, half, fork);
  const rear = addBone(bones, 'wheel', 0, r, -half, 0);
  const wheels: WheelSpot[] = [
    { x: 0, y: r, z: half, out: 0, spinBone: front, hubBone: fork, front: true },
    { x: 0, y: r, z: -half, out: 0, spinBone: rear, hubBone: -1, front: false },
  ];
  const rig: Rig = {
    bones,
    doors: [],
    bodyBones: { doors: [] },
    wheels,
    wheelBones: [front, rear],
    hubBones: [-1, -1],
    steering: null,
    fork,
    // The rider's root (feet) position: hips land on the seat through the seated clip's hip drop.
    seat: new THREE.Vector3(0, r + 0.47 - 0.55, -0.32),
  };
  const paint = paintSchemeFor(def);
  const build = (near: boolean): THREE.BufferGeometry => {
    const w = new MeshWriter();
    writeBike(w, def, fork, near);
    for (const spot of wheels) writeWheel(w, def, paint, spot, near);
    return w.toGeometry();
  };
  return { near: build(true), far: build(false), rig };
}

function boatModel(def: VehicleDef): { near: THREE.BufferGeometry; far: THREE.BufferGeometry; rig: Rig } {
  const rig: Rig = {
    bones: [{ name: 'body', x: 0, y: 0, z: 0, parent: -1 }],
    doors: [],
    bodyBones: { doors: [] },
    wheels: [],
    wheelBones: [],
    hubBones: [],
    steering: null,
    fork: -1,
    seat: new THREE.Vector3(0, def.height * 0.55 + 0.05, -0.55),
  };
  const build = (near: boolean): THREE.BufferGeometry => {
    const w = new MeshWriter();
    writeBoat(w, def, near);
    return w.toGeometry();
  };
  return { near: build(true), far: build(false), rig };
}

const cache = new Map<string, VehicleModel>();

/**
 * Builds (and caches per model) the vehicle's skinned geometry at two levels of detail: groups
 * for paint/trim (per-vertex surface response; the paint colour is a per-vehicle uniform), glass
 * and lights (with an `aLight` code per lamp), one bone per vertex.
 */
export function buildVehicleModel(def: VehicleDef): VehicleModel {
  const cached = cache.get(def.id);
  if (cached) return cached;
  let near: THREE.BufferGeometry;
  let far: THREE.BufferGeometry;
  let rig: Rig;
  if (def.kind === 'boat') ({ near, far, rig } = boatModel(def));
  else if (def.kind === 'bike') ({ near, far, rig } = bikeModel(def));
  else {
    const shape = bodyShapeFor(def);
    rig = carRig(def, shape);
    near = carGeometry(def, shape, rig, true);
    far = carGeometry(def, shape, rig, false);
  }
  near.computeBoundingSphere();
  const sphere = near.boundingSphere?.clone() ?? new THREE.Sphere(new THREE.Vector3(), def.length);
  sphere.radius *= 1.15;
  const model: VehicleModel = {
    geometry: near,
    farGeometry: far,
    bones: rig.bones,
    doors: rig.doors,
    wheelBones: rig.wheelBones,
    hubBones: rig.hubBones,
    forkBone: rig.fork,
    steering: rig.steering,
    seat: rig.seat,
    bounds: sphere,
  };
  cache.set(def.id, model);
  return model;
}

/** Number of cached vehicle models (debug overlay). */
export function vehicleModelCacheSize(): number {
  return cache.size;
}

/** Triangles of a geometry (all groups). */
export function triangleCount(geometry: THREE.BufferGeometry): number {
  return (geometry.index?.count ?? geometry.getAttribute('position').count) / 3;
}
