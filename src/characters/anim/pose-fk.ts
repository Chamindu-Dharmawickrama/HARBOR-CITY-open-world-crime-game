import * as THREE from 'three';
import {
  BONE_INDEX,
  BONE_PARENT,
  BONES,
  DEFAULT_BODY,
  restOffsets,
  type BoneName,
} from '../rig/skeleton-def';
import type { Pose } from './pose';

/** Joint positions and world rotations of a pose (model space, the root at `origin` facing +Z). */
export interface PoseJoints {
  position: Record<BoneName, THREE.Vector3>;
  rotation: Record<BoneName, THREE.Quaternion>;
}

/**
 * Forward kinematics of a pose on the reference skeleton (allocates: tests and tools only).
 */
export function poseJoints(pose: Pose, origin = new THREE.Vector3()): PoseJoints {
  const rest = restOffsets(DEFAULT_BODY);
  const rotation = {} as Record<BoneName, THREE.Quaternion>;
  const position = {} as Record<BoneName, THREE.Vector3>;
  for (const bone of BONES) {
    const o = BONE_INDEX[bone] * 4;
    const local = new THREE.Quaternion(pose.rot[o], pose.rot[o + 1], pose.rot[o + 2], pose.rot[o + 3]);
    const parent = BONE_PARENT[bone];
    const offset = new THREE.Vector3(...rest[bone]);
    if (bone === 'hips') offset.add(new THREE.Vector3(pose.hips[0], pose.hips[1], pose.hips[2]));
    if (!parent) {
      rotation[bone] = local;
      position[bone] = offset.add(origin);
      continue;
    }
    position[bone] = offset.applyQuaternion(rotation[parent]).add(position[parent]);
    rotation[bone] = rotation[parent].clone().multiply(local);
  }
  return { position, rotation };
}
