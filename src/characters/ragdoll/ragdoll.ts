import type { ImpulseJoint, RigidBody } from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { smoothstep } from '../../core/math';
import { Group, interactionGroups } from '../../physics/collision-groups';
import type { Thing } from '../../physics/contacts';
import type { DrawnBody } from '../../physics/drawn-body';
import type { PhysicsWorld } from '../../physics/physics-world';
import type { Pose } from '../anim/pose';
import type { CharacterView } from '../rig/character-view';
import { BONE_INDEX, BONE_PARENT, BONES, type BoneName } from '../rig/skeleton-def';
import { BALL_JOINTS, HINGES } from './anatomy';
import { Muscles } from './muscles';

/** Ragdoll parts collide with the world, street furniture, vehicles, debris and the harbour bed — not with each other. */
export const RAGDOLL_GROUPS = interactionGroups(
  Group.RAGDOLL,
  Group.WORLD | Group.PROP | Group.VEHICLE | Group.DEBRIS | Group.SEABED,
);

/** Where the open water is (the motor's environment fits). */
export interface RagdollWater {
  readonly waterLevel: number;
  isWater(x: number, z: number): boolean;
}

/**
 * A body in the water: `lift` × its weight is buoyancy (a drowned body barely sinks), `drag` the
 * velocity decay rate (1/s).
 */
export const RAGDOLL_WATER = { lift: 0.93, drag: 2.6 } as const;

const impulse = { x: 0, y: 0, z: 0 };

interface PartSpec {
  /** Bone whose joint is the body origin (its rotation is the body's). */
  bone: BoneName;
  /** Parent part (−1 for the pelvis). */
  parent: number;
  shape: 'box' | 'capsule' | 'ball';
  /** Box half extents / capsule [radius, half length] / ball [radius], reference (1.8 m) units. */
  size: readonly number[];
  /** Collider centre in the body frame, reference units. */
  centre: readonly [number, number, number];
  mass: number;
}

/** What a person weighs where they meet a vehicle (kg). The parts below are lighter, for calmer joints. */
export const BODY_MASS = 75;

/**
 * The 11 parts. Spine + chest form the torso (chest frozen at rest), neck + head the head, and
 * hands and feet ride on their forearm and shin.
 */
const PARTS: readonly PartSpec[] = [
  {
    bone: 'hips',
    parent: -1,
    shape: 'box',
    size: [0.16, 0.1, 0.1],
    centre: [0, -0.01, 0],
    mass: 11,
  },
  {
    bone: 'spine',
    parent: 0,
    shape: 'box',
    size: [0.18, 0.24, 0.11],
    centre: [0, 0.22, 0],
    mass: 20,
  },
  {
    bone: 'neck',
    parent: 1,
    shape: 'box',
    size: [0.1, 0.12, 0.11],
    centre: [0, 0.17, 0.01],
    mass: 5,
  },
  {
    bone: 'upperArmL',
    parent: 1,
    shape: 'capsule',
    size: [0.055, 0.1],
    centre: [0, -0.14, 0],
    mass: 2.5,
  },
  {
    bone: 'lowerArmL',
    parent: 3,
    shape: 'capsule',
    size: [0.05, 0.14],
    centre: [0, -0.2, 0],
    mass: 1.8,
  },
  {
    bone: 'upperArmR',
    parent: 1,
    shape: 'capsule',
    size: [0.055, 0.1],
    centre: [0, -0.14, 0],
    mass: 2.5,
  },
  {
    bone: 'lowerArmR',
    parent: 5,
    shape: 'capsule',
    size: [0.05, 0.14],
    centre: [0, -0.2, 0],
    mass: 1.8,
  },
  {
    bone: 'upperLegL',
    parent: 0,
    shape: 'capsule',
    size: [0.08, 0.15],
    centre: [0, -0.215, 0],
    mass: 8,
  },
  {
    bone: 'lowerLegL',
    parent: 7,
    shape: 'capsule',
    size: [0.065, 0.17],
    centre: [0, -0.22, 0.02],
    mass: 4.5,
  },
  {
    bone: 'upperLegR',
    parent: 0,
    shape: 'capsule',
    size: [0.08, 0.15],
    centre: [0, -0.215, 0],
    mass: 8,
  },
  {
    bone: 'lowerLegR',
    parent: 9,
    shape: 'capsule',
    size: [0.065, 0.17],
    centre: [0, -0.22, 0.02],
    mass: 4.5,
  },
];

export const RAGDOLL_PART_COUNT = PARTS.length;

/** No part moves faster than this (m/s): a bad contact never launches a body out of sight. */
const MAX_SPEED = 28;
/**
 * For its first EARLY_TIME seconds a ragdoll moves at most 1.5 × the push it was given + 3 m/s:
 * one that starts overlapping a car or a wall is eased out instead of shot away.
 */
const EARLY_TIME = 0.3;
/** Pelvis and chest, the first parts. */
const TRUNK = 2;
/** The trunk has come to rest: slower than this (m/s, rad/s) for so long (s). */
const SETTLED = { speed: 0.5, turn: 1.8, time: 0.15 } as const;
/** Whoever is awake then waits until their limbs are slower than this (m/s), but no longer than this (s). */
const LIMBS = { speed: 0.8, wait: 0.4 } as const;
/** People brace themselves while the trunk is faster than `full` (m/s); once it is slower than `none` they let go. */
const BRACE = { none: 0.8, full: 2.5 } as const;

const v1 = new THREE.Vector3();
const v2 = new THREE.Vector3();
const v3 = new THREE.Vector3();
const q1 = new THREE.Quaternion();
const q2 = new THREE.Quaternion();
const qInv = new THREE.Quaternion();
const hips = { x: 0, y: 0, z: 0 };
const partOfBone = new Int8Array(BONES.length).fill(-1);
PARTS.forEach((p, i) => (partOfBone[BONE_INDEX[p.bone]] = i));
/** Per part: the bones without parts between its parent part's bone and its own, top first. */
const BETWEEN: readonly (readonly number[])[] = PARTS.map((p) => {
  const out: number[] = [];
  if (p.parent < 0) return out;
  const top = PARTS[p.parent].bone;
  for (let b = BONE_PARENT[p.bone]; b && b !== top; b = BONE_PARENT[b]) out.unshift(BONE_INDEX[b]);
  return out;
});

/**
 * A physics ragdoll for one character: 11 Rapier bodies posed from the character's current
 * skeleton, joined by ball joints (hips, shoulders, neck, waist) and hinges (knees, elbows) that go
 * as far as those of a body do, with muscles for whoever is conscious. Bones without a part of their own (chest, clavicles, head,
 * hands, feet) keep the rotation they had when it started, in the joints and in the pose, so the
 * hand-over from the animation is seamless. `writePose` maps the bodies back onto the skeleton.
 */
export class Ragdoll {
  readonly bodies: RigidBody[] = [];
  private readonly drawn: DrawnBody[] = [];
  readonly joints: ImpulseJoint[] = [];
  private readonly muscles: Muscles;
  /** Seconds since creation, seconds all parts have been nearly still, and seconds the trunk has. */
  age = 0;
  stillTime = 0;
  private trunkStill = 0;
  private limbsMoving = true;
  /** Muscle tone: 0 = limp, 1 = wide awake (set by whoever owns the body). */
  tone = 0;
  private readonly scale: number;
  private readonly rot: THREE.Quaternion[] = PARTS.map(() => new THREE.Quaternion());
  /** Speed limit while young (see EARLY_TIME); raised by later pushes. */
  private earlyCap: number;
  /** Local rotations of the bones without a part, as they were at the start. */
  private readonly frozen = new Float32Array(BONES.length * 4);
  /**
   * Open water, if the body may end up in it: parts below the surface are nearly buoyant and
   * dragged, so a body drifts down slowly instead of dropping through the water.
   */
  water: RagdollWater | null = null;

  constructor(
    private readonly physics: PhysicsWorld,
    private readonly view: CharacterView,
    height: number,
    vx: number,
    vy: number,
    vz: number,
    /** Whose body it is. */
    who?: Thing,
  ) {
    const { rapier, world } = physics;
    this.muscles = new Muscles(rapier, world);
    this.scale = height / 1.8;
    const s = this.scale;
    this.earlyCap = Math.hypot(vx, vy, vz) * 1.5 + 3;
    const bones = view.rig.bones;
    for (let b = 0; b < BONES.length; b++) {
      const q = bones[b].quaternion;
      this.frozen[b * 4] = q.x;
      this.frozen[b * 4 + 1] = q.y;
      this.frozen[b * 4 + 2] = q.z;
      this.frozen[b * 4 + 3] = q.w;
    }
    for (let i = 0; i < PARTS.length; i++) {
      const part = PARTS[i];
      view.bonePosition(BONE_INDEX[part.bone], v1);
      view.boneRotation(BONE_INDEX[part.bone], q1);
      const body = world.createRigidBody(
        rapier.RigidBodyDesc.dynamic()
          .setTranslation(v1.x, v1.y, v1.z)
          .setRotation({ x: q1.x, y: q1.y, z: q1.z, w: q1.w })
          .setLinvel(vx, vy, vz)
          .setLinearDamping(0.05)
          // Strong angular damping stands in for joint friction (limbs and head do not roll about).
          .setAngularDamping(i <= 1 ? 2.5 : 5)
          .setCcdEnabled(i <= 1),
      );
      const [cx, cy, cz] = part.centre;
      let desc;
      if (part.shape === 'box')
        desc = rapier.ColliderDesc.cuboid(part.size[0] * s, part.size[1] * s, part.size[2] * s);
      else if (part.shape === 'capsule')
        desc = rapier.ColliderDesc.capsule(part.size[1] * s, part.size[0] * s);
      else desc = rapier.ColliderDesc.ball(part.size[0] * s);
      desc
        .setTranslation(cx * s, cy * s, cz * s)
        .setMass(part.mass)
        .setFriction(0.7)
        .setRestitution(0.05)
        .setCollisionGroups(RAGDOLL_GROUPS);
      const collider = world.createCollider(desc, body);
      if (who) physics.contacts.register(who, collider, part.bone);
      this.bodies.push(body);
      this.drawn.push(physics.follow(body));
    }
    // Joints: anchors are offsets from the parent part's bone through any frozen bones (as posed).
    for (let i = 1; i < PARTS.length; i++) {
      const part = PARTS[i];
      const anchor = this.restOffset(PARTS[part.parent].bone, part.bone);
      const parent = this.bodies[part.parent];
      const child = this.bodies[i];
      const { bone } = part;
      let joint: ImpulseJoint;
      if (bone in HINGES)
        joint = this.muscles.hinge(parent, child, anchor, HINGES[bone as keyof typeof HINGES]);
      else {
        q2.identity();
        for (const b of BETWEEN[i]) q2.multiply(this.startOf(b, q1));
        const spec = BALL_JOINTS[bone as keyof typeof BALL_JOINTS];
        ({ joint } = this.muscles.ball(parent, child, anchor, q2, this.startOf(BONE_INDEX[bone], q1), spec));
      }
      joint.setContactsEnabled(false);
      this.joints.push(joint);
    }
  }

  /** How a bone was turned against the one above it at the start. */
  private startOf(bone: number, out: THREE.Quaternion): THREE.Quaternion {
    const f = this.frozen;
    const o = bone * 4;
    return out.set(f[o], f[o + 1], f[o + 2], f[o + 3]);
  }

  /**
   * Position of bone `to`'s joint in the frame of ancestor bone `from`: the rest offsets down the
   * chain, turned by the frozen bones in between as they were posed.
   */
  private restOffset(from: BoneName, to: BoneName): { x: number; y: number; z: number } {
    const rest = this.view.rig.rest;
    // The chain below `from`, top first.
    const chain: BoneName[] = [];
    for (let b: BoneName | null = to; b && b !== from; b = BONE_PARENT[b]) chain.unshift(b);
    v3.set(0, 0, 0);
    q2.identity();
    for (const b of chain) {
      const i = BONE_INDEX[b];
      v1.copy(rest[i]).applyQuaternion(q2);
      v3.add(v1);
      q2.multiply(this.startOf(i, q1));
    }
    return { x: v3.x, y: v3.y, z: v3.z };
  }

  /** Adds a velocity change to every part (impacts, explosions). */
  push(dvx: number, dvy: number, dvz: number): void {
    this.earlyCap = Math.max(this.earlyCap, Math.hypot(dvx, dvy, dvz) * 1.5 + 3);
    for (const b of this.bodies) {
      const v = b.linvel();
      b.setLinvel({ x: v.x + dvx, y: v.y + dvy, z: v.z + dvz }, true);
    }
    this.stillTime = this.trunkStill = 0;
  }

  /**
   * Adds a velocity change to the part that carries `bone` (a bullet or a punch), the joints pass
   * some of it to the rest of the body.
   */
  pushPart(bone: BoneName, dvx: number, dvy: number, dvz: number): void {
    let b = partOfBone[BONE_INDEX[bone]];
    // Bones without a part of their own (chest, hands, feet) ride on an ancestor's part.
    let name: BoneName | null = bone;
    while (b < 0 && name) {
      name = BONE_PARENT[name];
      if (name) b = partOfBone[BONE_INDEX[name]];
    }
    const body = this.bodies[b < 0 ? 1 : b];
    if (!body) return;
    this.earlyCap = Math.max(this.earlyCap, Math.hypot(dvx, dvy, dvz) * 1.5 + 3);
    const v = body.linvel();
    body.setLinvel({ x: v.x + dvx, y: v.y + dvy, z: v.z + dvz }, true);
    this.stillTime = this.trunkStill = 0;
  }

  /** Index of the part nearest to a world point (for impulses at a contact). */
  nearestPart(x: number, y: number, z: number): number {
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < this.bodies.length; i++) {
      const t = this.bodies[i].translation();
      const d = (t.x - x) ** 2 + (t.y - y) ** 2 + (t.z - z) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }

  /** Tracks how long the ragdoll has been at rest, caps the parts' speed, applies the water. */
  step(dt: number): void {
    this.age += dt;
    this.muscles.step(dt, this.tone, this.bracing());
    const cap = this.age < EARLY_TIME ? Math.min(MAX_SPEED, this.earlyCap) : MAX_SPEED;
    let moving = false;
    let tumbling = false;
    this.limbsMoving = false;
    const water = this.water;
    const inWater = water !== null && this.inWater(water);
    for (let i = 0; i < this.bodies.length; i++) {
      const b = this.bodies[i];
      if (inWater && water && !b.isSleeping()) this.wade(b, water.waterLevel, dt);
      const v = b.linvel();
      const w = b.angvel();
      const v2 = v.x * v.x + v.y * v.y + v.z * v.z;
      if (v2 > cap * cap) {
        const k = cap / Math.sqrt(v2);
        b.setLinvel({ x: v.x * k, y: v.y * k, z: v.z * k }, true);
      }
      const w2 = w.x * w.x + w.y * w.y + w.z * w.z;
      if (v2 > 0.04 || w2 > 0.5) moving = true;
      if (i < TRUNK && (v2 > SETTLED.speed ** 2 || w2 > SETTLED.turn ** 2)) tumbling = true;
      if (v2 > LIMBS.speed ** 2) this.limbsMoving = true;
    }
    this.stillTime = moving ? 0 : this.stillTime + dt;
    this.trunkStill = tumbling ? 0 : this.trunkStill + dt;
  }

  private inWater(water: RagdollWater): boolean {
    const t = this.bodies[0].translation();
    return t.y < water.waterLevel + 1 && water.isWater(t.x, t.z);
  }

  /** Near-neutral buoyancy and water drag on a part below the surface. */
  private wade(b: RigidBody, level: number, dt: number): void {
    const t = b.translation();
    if (t.y >= level) return;
    const m = b.mass();
    const v = b.linvel();
    const keep = 1 / (1 + RAGDOLL_WATER.drag * dt);
    impulse.x = m * v.x * (keep - 1);
    impulse.y = m * (v.y * (keep - 1) + RAGDOLL_WATER.lift * 9.81 * dt);
    impulse.z = m * v.z * (keep - 1);
    b.applyImpulse(impulse, true);
  }

  /** The trunk has come to rest: whatever the limbs do, they are not falling any more. */
  get landed(): boolean {
    return this.stillTime > 0 || this.trunkStill > SETTLED.time;
  }

  /** The fall is over: all is still, or for somebody who is awake as soon as their trunk has come to rest. */
  get settled(): boolean {
    if (this.stillTime > 0.75 || this.age > 9) return true;
    return this.tone > 0 && this.trunkStill > (this.limbsMoving ? LIMBS.wait : SETTLED.time);
  }

  /** People brace themselves as long as they fall or slide. */
  private bracing(): number {
    const v = this.bodies[1].linvel();
    return smoothstep(BRACE.none, BRACE.full, Math.hypot(v.x, v.y, v.z));
  }

  /** Pelvis position now, or as the picture shows it (`alpha` between the last two steps). */
  pelvis(out: { x: number; y: number; z: number }, alpha = 1): { x: number; y: number; z: number } {
    this.drawn[0].position(alpha, out);
    return out;
  }

  /** Heading the body faces when lying (from the torso), radians. */
  heading(alpha = 1): number {
    this.drawn[1].rotation(alpha, q1);
    v1.set(0, 0, 1).applyQuaternion(q1);
    v2.set(0, 1, 0).applyQuaternion(q1);
    // Lying down the body's up axis is horizontal: face along it (head direction).
    const fx = Math.abs(v1.y) > 0.7 ? v2.x : v1.x;
    const fz = Math.abs(v1.y) > 0.7 ? v2.z : v1.z;
    return Math.atan2(fx, fz);
  }

  /**
   * Writes the ragdoll onto a skeleton pose relative to a root at (rx, ry, rz) facing `yaw`:
   * bone rotations from the parts (frozen bones as they started) and the hips offset. `alpha`: between the
   * last two steps, for the picture. `pelvisY` puts the pelvis at that height instead of where its body is.
   */
  writePose(out: Pose, rx: number, ry: number, rz: number, yaw: number, alpha = 1, pelvisY?: number): void {
    q2.setFromAxisAngle(v1.set(0, 1, 0), yaw);
    qInv.copy(q2).invert();
    for (let i = 0; i < PARTS.length; i++) this.drawn[i].rotation(alpha, this.rot[i]);
    for (let b = 0; b < BONES.length; b++) {
      const o = b * 4;
      const p = partOfBone[b];
      if (p < 0) {
        out.rot[o] = this.frozen[o];
        out.rot[o + 1] = this.frozen[o + 1];
        out.rot[o + 2] = this.frozen[o + 2];
        out.rot[o + 3] = this.frozen[o + 3];
        continue;
      }
      // Local = inverse(parent bone world) · part world, the parent bone's world being the parent
      // part's turned by the frozen bones in between; the hips are relative to the root.
      const parent = PARTS[p].parent;
      if (parent < 0) q1.copy(qInv).multiply(this.rot[p]);
      else {
        q1.copy(this.rot[parent]);
        for (const f of BETWEEN[p]) q1.multiply(this.startOf(f, q2));
        q1.invert().multiply(this.rot[p]);
      }
      out.rot[o] = q1.x;
      out.rot[o + 1] = q1.y;
      out.rot[o + 2] = q1.z;
      out.rot[o + 3] = q1.w;
    }
    const h = this.pelvis(hips, alpha);
    const restHips = this.view.rig.rest[BONE_INDEX.hips];
    v1.set(h.x - rx, (pelvisY ?? h.y) - ry, h.z - rz).applyQuaternion(qInv);
    out.hips[0] = v1.x - restHips.x;
    out.hips[1] = v1.y - restHips.y;
    out.hips[2] = v1.z - restHips.z;
  }

  dispose(): void {
    for (const j of this.joints) this.physics.world.removeImpulseJoint(j, false);
    for (const b of this.bodies) this.physics.removeBody(b);
    this.joints.length = 0;
    this.bodies.length = 0;
    this.drawn.length = 0;
  }
}
