import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { Rng } from '../../core/rng';
import { PhysicsWorld } from '../../physics/physics-world';
import { loadRapier, type Rapier } from '../../physics/rapier';
import { Pose } from '../anim/pose';
import { randomAppearance } from '../rig/appearance';
import { buildCharacter, createCharacterMaterial } from '../rig/character-mesh';
import { CharacterView } from '../rig/character-view';
import { BONE_INDEX } from '../rig/skeleton-def';
import { Ragdoll, RAGDOLL_PART_COUNT } from './ragdoll';

let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

function setup(): { physics: PhysicsWorld; view: CharacterView; height: number } {
  const physics = new PhysicsWorld(rapier);
  physics.createFixedBox({ halfExtents: [50, 1, 50], position: [0, -1, 0] });
  physics.world.step();
  const appearance = randomAppearance(new Rng(3));
  const view = new CharacterView(buildCharacter(appearance, createCharacterMaterial()), appearance.body);
  view.setTransform(0, 0, 0, 0.4);
  view.applyPose(new Pose());
  return { physics, view, height: appearance.body.height };
}

describe('ragdoll', () => {
  it('falls, stays jointed and inside the world, and settles', () => {
    const { physics, view, height } = setup();
    view.setTransform(0, 1.2, 0, 0.4);
    const ragdoll = new Ragdoll(physics, view, height, 1.5, 0, -2);
    expect(ragdoll.bodies).toHaveLength(RAGDOLL_PART_COUNT);
    let settledAt = Infinity;
    let worstFloor = 0;
    for (let t = 0; t < 8; t += 1 / 60) {
      physics.step();
      ragdoll.step(1 / 60);
      for (const b of ragdoll.bodies) {
        const p = b.translation();
        expect(Number.isFinite(p.x + p.y + p.z)).toBe(true);
        worstFloor = Math.min(worstFloor, p.y);
      }
      if (ragdoll.settled && settledAt === Infinity) settledAt = t;
    }
    expect(worstFloor).toBeGreaterThan(-0.12);
    expect(settledAt).toBeLessThan(6);
    // Joints hold: every child part's origin stays at its anchor on the parent.
    for (const joint of ragdoll.joints) {
      const a = joint.body1();
      const b = joint.body2();
      const anchor = joint.anchor1();
      const q = a.rotation();
      const world = new THREE.Vector3(anchor.x, anchor.y, anchor.z)
        .applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w))
        .add(new THREE.Vector3(a.translation().x, a.translation().y, a.translation().z));
      const c = b.translation();
      expect(world.distanceTo(new THREE.Vector3(c.x, c.y, c.z))).toBeLessThan(0.06);
    }
    // Lying on the floor.
    expect(ragdoll.pelvis({ x: 0, y: 0, z: 0 }).y).toBeLessThan(0.35);
    // Knees only bend backwards: the shin's relative rotation about X stays in its limits.
    const pose = new Pose();
    ragdoll.writePose(pose, 0, 0, 0, 0);
    for (const bone of ['lowerLegL', 'lowerLegR'] as const) {
      const o = BONE_INDEX[bone] * 4;
      const q = new THREE.Quaternion(pose.rot[o], pose.rot[o + 1], pose.rot[o + 2], pose.rot[o + 3]);
      const e = new THREE.Euler().setFromQuaternion(q, 'XYZ');
      expect(e.x).toBeGreaterThan(-0.25);
      expect(e.x).toBeLessThan(2.7);
    }
    ragdoll.dispose();
    expect(physics.bodyCount).toBe(0);
  });

  it('takes over the posed skeleton seamlessly, bones without parts included', () => {
    const { physics, view, height } = setup();
    // A slumped, turned pose: chest, clavicles, head, hands and feet have no part of their own.
    const pose = new Pose();
    pose.addEuler(BONE_INDEX.spine, 18, 10, 0);
    pose.addEuler(BONE_INDEX.chest, 24, -12, 6);
    pose.addEuler(BONE_INDEX.clavicleL, 0, 15, 12);
    pose.addEuler(BONE_INDEX.clavicleR, 0, -10, -14);
    pose.addEuler(BONE_INDEX.neck, 20, 0, 0);
    pose.addEuler(BONE_INDEX.head, 15, 25, 0);
    pose.addEuler(BONE_INDEX.upperArmL, -40, 0, 20);
    pose.addEuler(BONE_INDEX.lowerArmL, -50, 0, 0);
    pose.addEuler(BONE_INDEX.handL, 30, 0, 20);
    pose.addEuler(BONE_INDEX.upperLegR, -35, 0, 0);
    pose.addEuler(BONE_INDEX.lowerLegR, 60, 0, 0);
    pose.addEuler(BONE_INDEX.footR, -25, 0, 0);
    pose.hips[1] = -0.15;
    view.setTransform(1, 0.5, -2, 0.7);
    view.applyPose(pose);
    view.root.updateMatrixWorld(true);
    const before = view.rig.bones.map((b) => b.getWorldPosition(new THREE.Vector3()));
    const ragdoll = new Ragdoll(physics, view, height, 0, 0, 0);
    // A few steps with joints acting: a seamless start leaves nothing for them to correct.
    for (let i = 0; i < 3; i++) {
      physics.step();
      ragdoll.step(1 / 60);
    }
    const out = new Pose();
    ragdoll.writePose(out, 1, 0.5, -2, 0.7);
    view.setTransform(1, 0.5, -2, 0.7);
    view.applyPose(out);
    view.root.updateMatrixWorld(true);
    let worst = 0;
    const at = new THREE.Vector3();
    view.rig.bones.forEach((b, i) => {
      // Three steps of falling under gravity: ~1.6 cm.
      const d = b.getWorldPosition(at).distanceTo(before[i]);
      worst = Math.max(worst, d);
    });
    expect(worst).toBeLessThan(0.04);
    ragdoll.dispose();
  });

  it('started half inside a solid (a car beside them), it is eased out, not shot away', () => {
    const { physics, view, height } = setup();
    // A block through the right side of the body, like a parked car the arm overlaps.
    physics.createFixedBox({ halfExtents: [0.4, 0.8, 0.6], position: [-0.35, 0.8, 0] });
    physics.world.step();
    view.setTransform(0, 0, 0, 0);
    view.applyPose(new Pose());
    const ragdoll = new Ragdoll(physics, view, height, 0, 0.4, 0.8);
    let fastest = 0;
    for (let t = 0; t < 1; t += 1 / 60) {
      ragdoll.step(1 / 60);
      physics.step();
      for (const b of ragdoll.bodies) {
        const v = b.linvel();
        if (ragdoll.age > 2 / 60) fastest = Math.max(fastest, Math.hypot(v.x, v.y, v.z));
      }
    }
    const p = ragdoll.pelvis({ x: 0, y: 0, z: 0 });
    expect(Math.hypot(p.x, p.z)).toBeLessThan(2);
    expect(fastest).toBeLessThan(12);
    ragdoll.dispose();
  });

  it('a car-speed hit throws the body and it comes to rest', () => {
    const { physics, view, height } = setup();
    const ragdoll = new Ragdoll(physics, view, height, 11, 3, 0);
    for (let t = 0; t < 1; t += 1 / 60) physics.step();
    const p = ragdoll.pelvis({ x: 0, y: 0, z: 0 });
    expect(p.x).toBeGreaterThan(4);
    for (let t = 0; t < 10; t += 1 / 60) {
      physics.step();
      ragdoll.step(1 / 60);
    }
    expect(ragdoll.settled).toBe(true);
    ragdoll.dispose();
  });
});
