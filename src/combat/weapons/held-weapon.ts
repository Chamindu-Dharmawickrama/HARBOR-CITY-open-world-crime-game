import * as THREE from 'three';
import { solveTwoBoneIK } from '../../characters/anim/ik';
import type { CharacterView } from '../../characters/rig/character-view';
import { BONE_INDEX } from '../../characters/rig/skeleton-def';
import { weaponModel, type WeaponModel } from './weapon-models';

const handPos = new THREE.Vector3();
const handQuat = new THREE.Quaternion();
const bodyQuat = new THREE.Quaternion();
const carryQuat = new THREE.Quaternion();
const aimQuat = new THREE.Quaternion();
const palm = new THREE.Vector3();
const target = new THREE.Vector3();
const pole = new THREE.Vector3();
const euler = new THREE.Euler(0, 0, 0, 'YXZ');
/** Guns in the hand: barrel along the forearm (the hand's −Y), top of the gun toward the thumb (+Z). */
const GUN_IN_HAND = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
/** Bat / throwables: across the palm, pointing out past the thumb. */
const HELD_IN_HAND = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.25);

/**
 * The weapon in a character's right hand. Guns follow the hand while carried and point along the
 * aim direction while aiming (so the barrel lines up with the crosshair whatever the arm pose);
 * the left hand is pulled onto the fore-end or the pistol grip with two-bone IK.
 */
export class HeldWeapon {
  readonly mesh: THREE.Mesh;
  private model: WeaponModel | null = null;
  modelId: string | null = null;
  /** Muzzle position (world) after the last update. */
  readonly muzzle = new THREE.Vector3();
  /** Shell ejection port (world) after the last update. */
  readonly ejector = new THREE.Vector3();

  constructor(material: THREE.Material) {
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
    this.mesh.castShadow = true;
    this.mesh.visible = false;
    this.mesh.matrixAutoUpdate = true;
  }

  setModel(id: string | null): void {
    if (id === this.modelId) return;
    this.modelId = id;
    this.model = id ? weaponModel(id) : null;
    if (this.model) this.mesh.geometry = this.model.geometry;
    this.mesh.visible = this.model !== null;
  }

  setVisible(visible: boolean): void {
    this.mesh.visible = visible && this.model !== null;
  }

  /**
   * Places the weapon after the character's pose is applied. `aim` blends from the carried pose
   * to pointing along (yaw, pitch); `support` (0..1) pulls the left hand onto the grip.
   */
  update(view: CharacterView, scale: number, aim: number, yaw: number, pitch: number, support: number): void {
    const model = this.model;
    if (!model) return;
    const bones = view.rig.bones;
    view.bonePosition(BONE_INDEX.handR, handPos);
    view.boneRotation(BONE_INDEX.handR, handQuat);
    // Palm centre: a little past the wrist along the hand.
    palm
      .set(0, -0.075 * scale, 0.012 * scale)
      .applyQuaternion(handQuat)
      .add(handPos);
    if (model.mount === 'aim') {
      carryQuat.copy(handQuat).multiply(GUN_IN_HAND);
      euler.set(-pitch, yaw, 0, 'YXZ');
      aimQuat.setFromEuler(euler);
      this.mesh.quaternion.slerpQuaternions(carryQuat, aimQuat, Math.min(1, Math.max(0, aim)));
    } else this.mesh.quaternion.copy(handQuat).multiply(HELD_IN_HAND);
    this.mesh.position.copy(palm);
    this.mesh.scale.setScalar(1);
    this.mesh.updateMatrixWorld(true);
    this.muzzle.copy(model.muzzle).applyMatrix4(this.mesh.matrixWorld);
    if (model.ejector) this.ejector.copy(model.ejector).applyMatrix4(this.mesh.matrixWorld);
    else this.ejector.copy(this.muzzle);
    if (model.support && support > 0.01) {
      target.copy(model.support).applyMatrix4(this.mesh.matrixWorld);
      // Elbow down and out to the character's left.
      pole.set(Math.cos(yaw) * 0.6, -1, -Math.sin(yaw) * 0.6);
      // The arm is solved in the axes of the body.
      view.root.worldToLocal(target);
      pole.applyQuaternion(view.root.getWorldQuaternion(bodyQuat).invert());
      solveTwoBoneIK(
        bones[BONE_INDEX.upperArmL],
        bones[BONE_INDEX.lowerArmL],
        bones[BONE_INDEX.handL],
        target,
        pole,
        support,
      );
    }
  }

  dispose(): void {
    this.mesh.removeFromParent();
  }
}
