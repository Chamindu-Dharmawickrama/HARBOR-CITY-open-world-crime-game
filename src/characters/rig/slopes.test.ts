import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ANIMATION_CLIPS, PROCEDURAL_MOTION } from '../../content/animations';
import { Animator, emptyAnimatorInput } from '../anim/animator';
import { buildClipLibrary } from '../anim/clip-library';
import { NEUTRAL_STYLE } from '../anim/motion-style';
import { Pose } from '../anim/pose';
import { PLAYER_APPEARANCE } from './appearance';
import { buildCharacter, createCharacterMaterial } from './character-mesh';
import { CharacterView, type GroundQuery } from './character-view';
import { BONE_INDEX } from './skeleton-def';

const library = buildClipLibrary(ANIMATION_CLIPS, PROCEDURAL_MOTION);
const material = createCharacterMaterial();
const DT = 1 / 60;
const FEET = [BONE_INDEX.footL, BONE_INDEX.footR];
/** Underside of the foot, seen from the ankle: heel and ball. */
const SOLE = [new THREE.Vector3(0, -0.08, -0.05), new THREE.Vector3(0, -0.08, 0.128)];

/** A plane that rises by `along` per metre toward +Z and by `across` toward +X. */
class Hill implements GroundQuery {
  constructor(
    readonly along: number,
    readonly across: number,
  ) {}

  at(x: number, z: number): number {
    return x * this.across + z * this.along;
  }

  groundHeight(x: number, _fromY: number, z: number, _maxDrop: number, normal: THREE.Vector3): number {
    normal.set(-this.across, 1, -this.along).normalize();
    return this.at(x, z);
  }
}

/** Heights of left heel, left ball, right heel and right ball over the ground, picture by picture. */
function heights(hill: Hill, speed: number, yaw: number, seconds: number): number[][] {
  const { body } = PLAYER_APPEARANCE;
  const view = new CharacterView(buildCharacter(PLAYER_APPEARANCE, material), body);
  const animator = new Animator(library, {
    scale: view.scale,
    style: { ...NEUTRAL_STYLE, shiftEvery: 1e6 },
  });
  const input = emptyAnimatorInput();
  input.speed = speed;
  input.heading = yaw;
  const pose = new Pose();
  const point = new THREE.Vector3();
  const turned = new THREE.Quaternion();
  const seen: number[][] = [];
  let x = 0;
  let z = 0;
  for (let t = 0; t < seconds; t += DT) {
    x += Math.sin(yaw) * speed * DT;
    z += Math.cos(yaw) * speed * DT;
    input.x = x;
    input.z = z;
    view.setTransform(x, hill.at(x, z), z, yaw);
    animator.update(input, DT, pose);
    view.applyPose(pose);
    view.plantFeet(hill, 1, DT);
    const row: number[] = [];
    for (const foot of FEET) {
      view.boneRotation(foot, turned);
      for (const place of SOLE) {
        view.bonePosition(foot, point);
        point.add(place.clone().multiplyScalar(view.scale).applyQuaternion(turned));
        row.push(point.y - hill.at(point.x, point.z));
      }
    }
    if (t > 1) seen.push(row);
  }
  return seen;
}

const LEVEL = new Hill(0, 0);
const HILLS: [name: string, hill: Hill][] = [
  ['uphill', new Hill(0.1, 0)],
  ['downhill', new Hill(-0.1, 0)],
  ['across the slope', new Hill(0, 0.1)],
];

describe('REG-C07: feet follow the slope of the ground', () => {
  it.each(HILLS)('standing, looking %s: heels and toes touch it', (_name, hill) => {
    for (const yaw of [0, 0.7])
      for (const h of heights(hill, 0, yaw, 2).at(-1)!) expect(Math.abs(h)).toBeLessThan(0.02);
  });

  it.each(HILLS)('walking %s: heels and toes touch it where they touch level ground', (_name, hill) => {
    for (const speed of [1.4, 4.6]) {
      const level = heights(LEVEL, speed, 0, 4);
      const sloping = heights(hill, speed, 0, 4);
      let touches = 0;
      let worst = 0;
      level.forEach((row, i) =>
        row.forEach((h, k) => {
          if (h > 0.01) return;
          touches++;
          worst = Math.max(worst, Math.abs(sloping[i][k] - h));
        }),
      );
      expect(touches).toBeGreaterThan(100);
      expect(worst).toBeLessThan(0.02);
    }
  });
});
