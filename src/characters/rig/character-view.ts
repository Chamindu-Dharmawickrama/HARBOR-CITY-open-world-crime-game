import * as THREE from 'three';
import { headingOf } from '../../core/attitude';
import { clamp, damp } from '../../core/math';
import { SHADOW_PROXY_LAYER } from '../../rendering/shadow-layers';
import { solveTwoBoneIK } from '../anim/ik';
import type { Pose } from '../anim/pose';
import type { CharacterRig } from './character-mesh';
import { ankleHeight, BONE_COUNT, BONE_INDEX, REFERENCE_HEIGHT, type BodyParams } from './skeleton-def';

/** Ground height lookup for foot placement (implemented with physics ray casts by the caller). */
export interface GroundQuery {
  /** Height of the walkable surface below (x, fromY, z) within `maxDrop`, or null; `normal` = the way it faces. */
  groundHeight(x: number, fromY: number, z: number, maxDrop: number, normal: THREE.Vector3): number | null;
}

const MAX_HIPS_DROP = 0.35;
const FOOT_PROBE_UP = 0.45;
const FOOT_PROBE_DOWN = 0.9;
/** An ankle bends no further (rise per metre), and follows the slope at this rate (1/s). */
const MAX_SLOPE = 0.45;
const SLOPE_RATE = 14;

const LEGS = [
  [BONE_INDEX.upperLegL, BONE_INDEX.lowerLegL, BONE_INDEX.footL],
  [BONE_INDEX.upperLegR, BONE_INDEX.lowerLegR, BONE_INDEX.footR],
] as const;

const ankle = new THREE.Vector3();
const target = new THREE.Vector3();
const normal = new THREE.Vector3();
const pole = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const turn = new THREE.Quaternion();
const sole = new THREE.Quaternion();

/** What the ground does to a foot: its slope (rise per metre east and south), a step up or down, and both together (m). */
interface Footing {
  slopeX: number;
  slopeZ: number;
  step: number;
  offset: number;
  tilted: boolean;
  used: boolean;
}

const level = (): Footing => ({ slopeX: 0, slopeZ: 0, step: 0, offset: 0, tilted: false, used: false });

/**
 * The visible character: positions the rig at the character's feet with its facing yaw,
 * applies animation poses to the bones, and plants the feet on uneven ground (kerbs, steps,
 * slopes) with two-bone leg IK and a pelvis drop.
 */
export class CharacterView {
  readonly root = new THREE.Group();
  private readonly bones: readonly THREE.Bone[];
  private readonly rest: readonly THREE.Vector3[];
  private readonly ankleHeight: number;
  /** Body height relative to the reference skeleton (animation cadence and pelvis offsets). */
  readonly scale: number;
  private hipsDrop = 0;
  private readonly footing = [level(), level()] as const;
  private yaw = 0;
  /** The material of the far mesh while it fades in. */
  private solid: THREE.Material | null = null;

  constructor(
    readonly rig: CharacterRig,
    body: BodyParams,
  ) {
    this.bones = rig.bones;
    this.rest = rig.rest;
    this.ankleHeight = ankleHeight(body);
    this.scale = body.height / REFERENCE_HEIGHT;
    this.root.add(rig.mesh, rig.far);
    // Generous bounds: poses (lying down, swimming) reach well outside the bind pose.
    const s = body.height / 1.8;
    rig.mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.8 * s, 0), 1.9 * s);
    rig.far.boundingSphere = rig.mesh.boundingSphere.clone();
    rig.mesh.castShadow = false;
    rig.far.visible = true;
    rig.far.layers.set(rig.mesh.visible ? SHADOW_PROXY_LAYER : 0);
  }

  /** Where a bone is in the world, with the pose it has now. */
  bonePosition(bone: number, out: THREE.Vector3): THREE.Vector3 {
    this.root.updateWorldMatrix(true, false);
    return this.bones[bone].getWorldPosition(out).applyMatrix4(this.root.matrixWorld);
  }

  /** How a bone is turned in the world, with the pose it has now. */
  boneRotation(bone: number, out: THREE.Quaternion): THREE.Quaternion {
    this.bones[bone].getWorldQuaternion(out);
    return out.premultiply(this.root.getWorldQuaternion(turn));
  }

  /** Facing yaw (rad) of the last transform. */
  get heading(): number {
    return this.yaw;
  }

  /** Near (detailed) or far mesh. */
  get near(): boolean {
    return this.rig.mesh.visible;
  }

  /**
   * Shows the near or the far mesh (far while the near one is not built yet). The far mesh always
   * casts the shadow: while the near mesh is shown it stays on the shadow-proxy layer (a quarter
   * of the triangles in every cascade; the gap between the two surfaces is well inside the
   * shadow's normal bias, so the near body does not self-shadow).
   */
  setDetail(near: boolean): void {
    if (!this.rig.nearBuilt) near = false;
    if (this.rig.mesh.visible === near) return;
    this.rig.mesh.visible = near;
    this.rig.far.layers.set(near ? SHADOW_PROXY_LAYER : 0);
  }

  setCastShadow(cast: boolean): void {
    this.rig.far.castShadow = cast && !this.fading;
  }

  /** Somebody who is just appearing far away. */
  get fading(): boolean {
    return this.solid !== null;
  }

  /** Draws the far mesh with a material that is only partly there; null: with its own again. */
  fade(material: THREE.Material | null): void {
    const { far } = this.rig;
    if (material) {
      this.solid ??= far.material as THREE.Material;
      far.material = material;
    } else if (this.solid) {
      far.material = this.solid;
      this.solid = null;
    }
  }

  setTransform(x: number, y: number, z: number, yaw: number): void {
    this.root.position.set(x, y, z);
    this.root.rotation.set(0, yaw, 0);
    this.yaw = yaw;
  }

  /** Full orientation (seated in a pitching/rolling vehicle). */
  setTransformQuat(x: number, y: number, z: number, q: THREE.Quaternion): void {
    this.root.position.set(x, y, z);
    this.root.quaternion.copy(q);
    this.yaw = headingOf(q);
  }

  setVisible(visible: boolean): void {
    this.root.visible = visible;
  }

  applyPose(pose: Pose): void {
    const rot = pose.rot;
    for (let b = 0; b < BONE_COUNT; b++) {
      const o = b * 4;
      this.bones[b].quaternion.set(rot[o], rot[o + 1], rot[o + 2], rot[o + 3]);
    }
    const hips = this.bones[BONE_INDEX.hips];
    const rest = this.rest[BONE_INDEX.hips];
    hips.position.set(rest.x + pose.hips[0], rest.y + pose.hips[1], rest.z + pose.hips[2]);
  }

  /** The feet are not where the animation has them: `plantFeet` has something to undo. */
  get planted(): boolean {
    return this.hipsDrop !== 0 || this.footing[0].used || this.footing[1].used;
  }

  /**
   * Foot IK: probes the ground under each ankle, lowers the pelvis so the lower foot can reach, and bends each leg so
   * the foot keeps its animated lift above the real ground and lies on it as it would on level ground.
   * Call after applyPose. `weight` fades the effect (0 = pure animation).
   */
  plantFeet(ground: GroundQuery, weight: number, dt: number): void {
    const root = this.root.position;
    let lowest = 0;
    for (let i = 0; i < 2; i++) {
      const f = this.footing[i];
      this.bonePosition(LEGS[i][2], ankle);
      const dx = ankle.x - root.x;
      const dz = ankle.z - root.z;
      normal.set(0, 1, 0);
      let step = 0;
      const y =
        weight > 0
          ? ground.groundHeight(
              ankle.x,
              root.y + FOOT_PROBE_UP,
              ankle.z,
              FOOT_PROBE_UP + FOOT_PROBE_DOWN,
              normal,
            )
          : null;
      if (y === null) normal.set(0, 1, 0);
      const slopeX = clamp(-normal.x / normal.y, -MAX_SLOPE, MAX_SLOPE) * weight;
      const slopeZ = clamp(-normal.z / normal.y, -MAX_SLOPE, MAX_SLOPE) * weight;
      f.slopeX = damp(f.slopeX, slopeX, SLOPE_RATE, dt);
      f.slopeZ = damp(f.slopeZ, slopeZ, SLOPE_RATE, dt);
      // The slope moves with the foot at once; what is left (kerbs, steps) follows smoothly.
      const rise = f.slopeX * dx + f.slopeZ * dz;
      // The sole lies `ankleHeight` under the ankle across the slope, which is a little more straight down.
      const under = this.ankleHeight * (Math.sqrt(1 + f.slopeX * f.slopeX + f.slopeZ * f.slopeZ) - 1);
      if (y !== null) step = clamp(y - root.y - rise, -MAX_HIPS_DROP, 0.3) * weight;
      f.step = damp(f.step, step, 18, dt);
      f.offset = clamp(f.step + rise + under, -MAX_HIPS_DROP, 0.3);
      f.tilted = Math.abs(f.slopeX) + Math.abs(f.slopeZ) > 1e-3;
      f.used = f.tilted || Math.abs(f.offset) > 1e-4;
      lowest = Math.min(lowest, f.offset);
    }
    this.hipsDrop = damp(this.hipsDrop, lowest, 14, dt);
    if (Math.abs(this.hipsDrop) < 1e-4) this.hipsDrop = 0;
    if (!this.planted) return;
    const hips = this.bones[BONE_INDEX.hips];
    hips.position.y += this.hipsDrop;
    // Knees bend the way the hips face.
    pole.set(0, 0, 1).applyQuaternion(hips.quaternion).setY(0).normalize();
    for (let i = 0; i < 2; i++) {
      const [u, l, end] = LEGS[i];
      const f = this.footing[i];
      const foot = this.bones[end];
      // In the axes of the body, which stands upright.
      foot.getWorldPosition(ankle);
      foot.getWorldQuaternion(sole);
      // After the pelvis drop every ankle moved down by hipsDrop; restore each foot's own offset.
      target.copy(ankle);
      target.y += f.offset - this.hipsDrop;
      if (Math.abs(target.y - ankle.y) >= 1e-4)
        solveTwoBoneIK(this.bones[u], this.bones[l], foot, target, pole);
      if (f.tilted) {
        normal
          .set(-f.slopeX, 1, -f.slopeZ)
          .normalize()
          .applyQuaternion(turn.copy(this.root.quaternion).invert());
        sole.premultiply(turn.setFromUnitVectors(UP, normal));
      }
      // Whatever the leg had to do, the foot lies as the animation has it, tilted with the ground.
      foot.quaternion.copy(this.bones[l].getWorldQuaternion(turn).invert().multiply(sole));
    }
  }
}
