import * as THREE from 'three';
import type { SeatRoom } from '../../characters/anim/sitting';
import type { VehicleDef } from '../vehicle-def';
import { writeBike, writeBoat } from './bike-boat-mesh';
import { writeBodyDetails } from './body-details';
import { writeInsides } from './body-insides';
import {
  FAR_BODY,
  NEAR_BODY,
  WRECK_BODY,
  writeGreenhouse,
  writeLowerBody,
  writeUnderside,
  type BodyBones,
  type BodyDetail,
} from './body-mesh';
import { bodyShapeFor, BONNET_MIN, bonnetSpan, monotoneCubic, type BodyShape } from './body-shape';
import { cutOut, freeShape, ownShape, prepareSheet, press } from './dented-shape';
import { Dents } from './dents';
import { driverRoom, steeringPose, writeInterior } from './interior-mesh';
import { MeshWriter } from './mesh-writer';
import { paintSchemeFor } from './paint-scheme';
import { writeWheel, type WheelSpot } from './wheel-mesh';

export { VehicleGroup } from './mesh-writer';

/**
 * Bone layout: 0 = body, then doors (left/right per door span), bonnet and bumpers, then per wheel a hub (steers
 * and travels) with its spinning wheel, the steering wheel, and (bikes) the fork.
 */
export interface VehicleModel {
  /** Detailed mesh (interior, brakes, lamp internals); `farGeometry` is the distant level. */
  readonly geometry: THREE.BufferGeometry;
  readonly farGeometry: THREE.BufferGeometry;
  /** The distant level of a damaged vehicle: finer panels, and what lies behind the parts that come off. */
  readonly wreckGeometry: THREE.BufferGeometry;
  /** Local positions of every bone (rest pose) and its parent (−1 for the body). */
  readonly bones: readonly { name: string; x: number; y: number; z: number; parent: number }[];
  readonly doors: readonly DoorInfo[];
  /** What can bend and come off: the doors (in the same order, first), bonnet, bumpers. */
  readonly parts: readonly PartInfo[];
  /** Spinning bone per sim wheel (same order as RaycastVehicle.wheels). */
  readonly wheelBones: readonly number[];
  /** Steering/suspension bone per sim wheel (−1: the wheel bone does it, bikes). */
  readonly hubBones: readonly number[];
  readonly forkBone: number;
  /** Steering wheel bone and its column axis (vehicle frame), or null. */
  readonly steering: { bone: number; axis: THREE.Vector3 } | null;
  /** Where the driver sits (local), and where they stand to get in, per door. */
  readonly seat: THREE.Vector3;
  /** What the driver has to fit in; null on bikes and boats. */
  readonly room: SeatRoom | null;
  readonly bounds: THREE.Sphere;
  /** 1 per bone whose parts never dent: wheels, hubs, steering wheel, fork. */
  readonly rigid: Uint8Array;
}

export interface DoorInfo {
  bone: number;
  /** +1 = left side (+X), −1 = right side. */
  side: 1 | -1;
  front: boolean;
  /** Where a character stands to open this door (local, on the ground). */
  stand: THREE.Vector3;
}

/** A part that bends and comes off in a crash. */
export interface PartInfo {
  readonly kind: 'door' | 'bonnet' | 'bumper';
  readonly bone: number;
  /** Its hinge (vehicle frame); a bumper hangs from its middle. */
  readonly hinge: THREE.Vector3;
  /** What it takes up (vehicle frame). */
  readonly box: THREE.Box3;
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
  room: SeatRoom | null;
}

function addBone(bones: Bone[], name: string, x: number, y: number, z: number, parent: number): number {
  bones.push({ name, x, y, z, parent });
  return bones.length - 1;
}

/** Bones and attachment points of a car body. */
function carRig(def: VehicleDef, shape: BodyShape): Rig {
  const bones: Bone[] = [{ name: 'body', x: 0, y: 0, z: 0, parent: -1 }];
  const doors: DoorInfo[] = [];
  const bodyBones: BodyBones = { doors: [], bonnet: 0, bumperFront: 0, bumperRear: 0 };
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
  const bonnet = bonnetSpan(shape);
  if (bonnet.z1 - bonnet.z0 > BONNET_MIN)
    bodyBones.bonnet = addBone(bones, 'bonnet', 0, monotoneCubic(shape.deck, bonnet.z0), bonnet.z0, 0);
  const middle = ([y0, y1]: readonly [number, number]): number => (y0 + y1) / 2;
  bodyBones.bumperFront = addBone(
    bones,
    'bumperF',
    0,
    middle(shape.bumperFront),
    shape.zFront - shape.bumperDepth,
    0,
  );
  bodyBones.bumperRear = addBone(
    bones,
    'bumperR',
    0,
    middle(shape.bumperRear),
    shape.zRear + shape.bumperDepth,
    0,
  );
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
    room: driverRoom(shape),
  };
}

/** Edges of a body that can be dented run no farther than this across it (m). */
const WIDEST_PANEL = 0.4;

function carGeometry(
  def: VehicleDef,
  shape: BodyShape,
  rig: Rig,
  detail: BodyDetail,
  near = false,
): THREE.BufferGeometry {
  const w = new MeshWriter();
  const paint = paintSchemeFor(def);
  writeLowerBody(w, def, shape, detail, paint, rig.bodyBones);
  writeGreenhouse(w, shape, detail, paint, rig.bodyBones);
  for (const spot of rig.wheels) writeWheel(w, def, paint, spot, near);
  const details = w.vertexCount;
  writeBodyDetails({ w, def, s: shape, d: detail, paint, bones: rig.bodyBones, near });
  // Whatever sits on a bumper goes with it.
  const { bumperFront, bumperRear } = rig.bodyBones;
  const front = shape.zFront - shape.bumperDepth - 0.03;
  const rear = shape.zRear + shape.bumperDepth + 0.03;
  w.rebind(details, ({ min, max }, bone) => {
    if (bone !== 0) return bone;
    if (min.z > front && max.y < shape.bumperFront[1] + 0.03) return bumperFront;
    if (max.z < rear && max.y < shape.bumperRear[1] + 0.03) return bumperRear;
    return bone;
  });
  if (detail !== FAR_BODY) {
    writeInsides(w, def, shape, detail, paint, rig.bodyBones, near);
    w.splitAcross(WIDEST_PANEL);
  }
  if (near) writeUnderside(w, def, shape, detail, paint);
  if (near && rig.steering) writeInterior(w, def, shape, paint, rig.steering.bone);
  return w.toGeometry();
}

/** Bikes and boats are one piece. */
const NO_PARTS: BodyBones = { doors: [], bonnet: 0, bumperFront: 0, bumperRear: 0 };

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
    bodyBones: NO_PARTS,
    wheels,
    wheelBones: [front, rear],
    hubBones: [-1, -1],
    steering: null,
    fork,
    // The rider's root (feet) position: hips land on the seat through the seated clip's hip drop.
    seat: new THREE.Vector3(0, r + 0.47 - 0.55, -0.32),
    room: null,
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
    bodyBones: NO_PARTS,
    wheels: [],
    wheelBones: [],
    hubBones: [],
    steering: null,
    fork: -1,
    seat: new THREE.Vector3(0, def.height * 0.55 + 0.05, -0.55),
    room: null,
  };
  const build = (near: boolean): THREE.BufferGeometry => {
    const w = new MeshWriter();
    writeBoat(w, def, near);
    return w.toGeometry();
  };
  return { near: build(true), far: build(false), rig };
}

function rigidBones({ bones, wheelBones, hubBones, fork, steering }: Rig): Uint8Array {
  const mask = new Uint8Array(bones.length);
  for (const b of [...wheelBones, ...hubBones, fork, steering?.bone ?? -1]) if (b >= 0) mask[b] = 1;
  return mask;
}

/** The parts of a body and the room they take up. */
function partsOf({ bones, doors, bodyBones }: Rig, near: THREE.BufferGeometry): PartInfo[] {
  const { bonnet, bumperFront, bumperRear } = bodyBones;
  const list: [PartInfo['kind'], number][] = doors.map(({ bone }) => ['door', bone]);
  if (bonnet > 0) list.push(['bonnet', bonnet]);
  if (bumperFront > 0) list.push(['bumper', bumperFront], ['bumper', bumperRear]);
  const position = near.getAttribute('position');
  const skin = near.getAttribute('skinIndex');
  const boxes = bones.map(() => new THREE.Box3());
  const p = new THREE.Vector3();
  for (let i = 0; i < position.count; i++)
    boxes[skin.getX(i)].expandByPoint(p.fromBufferAttribute(position, i));
  return list.map(([kind, bone]) => {
    const { x, y, z } = bones[bone];
    return { kind, bone, hinge: new THREE.Vector3(x, y, z), box: boxes[bone] };
  });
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
  let wreck: THREE.BufferGeometry | null = null;
  let rig: Rig;
  if (def.kind === 'boat') ({ near, far, rig } = boatModel(def));
  else if (def.kind === 'bike') ({ near, far, rig } = bikeModel(def));
  else {
    const shape = bodyShapeFor(def);
    rig = carRig(def, shape);
    near = carGeometry(def, shape, rig, NEAR_BODY, true);
    far = carGeometry(def, shape, rig, FAR_BODY);
    wreck = carGeometry(def, shape, rig, WRECK_BODY);
  }
  near.computeBoundingSphere();
  const sphere = near.boundingSphere?.clone() ?? new THREE.Sphere(new THREE.Vector3(), def.length);
  sphere.radius *= 1.15;
  const model: VehicleModel = {
    geometry: near,
    farGeometry: far,
    wreckGeometry: wreck ?? far,
    bones: rig.bones,
    doors: rig.doors,
    parts: partsOf(rig, near),
    wheelBones: rig.wheelBones,
    hubBones: rig.hubBones,
    forkBone: rig.fork,
    steering: rig.steering,
    seat: rig.seat,
    room: rig.room,
    bounds: sphere,
    rigid: rigidBones(rig),
  };
  // Now, while loading: the first crash of its kind would be late otherwise.
  prepareSheet(model.geometry, model.rigid);
  prepareSheet(model.wreckGeometry, model.rigid);
  cache.set(def.id, model);
  return model;
}

/**
 * Dents and takes apart a few models that nobody sees: the browser translates code that runs for the first time slowly,
 * and the first crash would be some 10 ms late.
 */
export function rehearseCrash(): void {
  const box = new THREE.Box3();
  for (const { geometry, wreckGeometry, rigid, parts, bounds } of cache.values()) {
    if (parts.length === 0) continue;
    for (const rest of [geometry, wreckGeometry]) {
      const own = ownShape(rest);
      const sheet = prepareSheet(rest, rigid);
      const dents = new Dents();
      const nose = bounds.center.z + bounds.radius * 0.8;
      box.min.set(-0.5, 0.3, nose - 0.4);
      box.max.set(0.5, 0.8, nose);
      press(own, rest, sheet, dents.list, dents.add(box, { x: 0, y: 0, z: -1 }, 0.2));
      cutOut(own, sheet, parts[parts.length - 1].bone, bounds.center).dispose();
      freeShape(own);
    }
  }
}

/** Number of cached vehicle models (debug overlay). */
export function vehicleModelCacheSize(): number {
  return cache.size;
}

/** Triangles of a geometry (all groups). */
export function triangleCount(geometry: THREE.BufferGeometry): number {
  return (geometry.index?.count ?? geometry.getAttribute('position').count) / 3;
}
