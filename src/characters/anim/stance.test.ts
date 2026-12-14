import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ARM_POSES, STANCES } from '../../content/animations';
import { Clip } from './clip';
import { Pose } from './pose';
import { poseJoints } from './pose-fk';
import { synthesizeArmPose, synthesizeStance } from './stance';

const ANKLE_Y = 0.08;

describe('stance synthesis', () => {
  it('keeps both feet planted and flat through the sway', () => {
    for (const spec of STANCES) {
      const result = synthesizeStance(spec);
      expect(result.maxSlip, spec.name).toBeLessThan(1e-4);
      const clip = new Clip(result.clip);
      const pose = new Pose();
      let first: THREE.Vector3[] | null = null;
      for (let i = 0; i <= 20; i++) {
        clip.sample((i / 20) * clip.duration, pose);
        const joints = poseJoints(pose);
        const ankles = [joints.position.footL, joints.position.footR];
        first ??= ankles.map((a) => a.clone());
        ankles.forEach((ankle, k) => {
          // Sampled between keys the IK solution is interpolated: within a couple of millimetres.
          expect(ankle.distanceTo((first as THREE.Vector3[])[k]), spec.name).toBeLessThan(0.003);
          expect(Math.abs(ankle.y - ANKLE_Y), spec.name).toBeLessThan(0.003);
        });
        // Soles flat: the foot's forward axis stays level.
        for (const bone of ['footL', 'footR'] as const) {
          const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(joints.rotation[bone]);
          expect(Math.abs(forward.y), `${spec.name} ${bone}`).toBeLessThan(0.02);
        }
      }
    }
  });

  it('shifts the pelvis over the weight foot and bends the free knee', () => {
    const knee = (pose: Pose, side: 'L' | 'R'): number => {
      const j = poseJoints(pose).position;
      const hip = j[`upperLeg${side}`];
      const k = j[`lowerLeg${side}`];
      const ankle = j[`foot${side}`];
      const a = hip.clone().sub(k).normalize();
      const b = ankle.clone().sub(k).normalize();
      return 180 - (Math.acos(Math.max(-1, Math.min(1, a.dot(b)))) * 180) / Math.PI;
    };
    for (const [name, weightSide, freeSide, sign] of [
      ['idleWeightL', 'L', 'R', 1],
      ['idleWeightR', 'R', 'L', -1],
    ] as const) {
      const spec = STANCES.find((s) => s.name === name);
      if (!spec) throw new Error(name);
      const pose = new Pose();
      new Clip(synthesizeStance(spec).clip).sample(0, pose);
      // The left is +X: weight on the left moves the pelvis toward +X.
      expect(pose.hips[0] * sign, name).toBeGreaterThan(0.03);
      expect(knee(pose, freeSide), name).toBeGreaterThan(knee(pose, weightSide) + 8);
      expect(knee(pose, weightSide), name).toBeLessThan(8);
    }
  });

  it('reaches every idle arm pose target', () => {
    for (const spec of ARM_POSES) {
      const result = synthesizeArmPose(spec);
      expect(result.maxError, spec.name).toBeLessThan(1e-3);
      const pose = new Pose();
      new Clip(result.clip).sample(0, pose);
      const j = poseJoints(pose).position;
      expect(j.handL.distanceTo(new THREE.Vector3(...spec.left.wrist)), spec.name).toBeLessThan(0.002);
      expect(j.handR.distanceTo(new THREE.Vector3(...spec.right.wrist)), spec.name).toBeLessThan(0.002);
    }
  });
});
