import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ANIMATION_CLIPS, PROCEDURAL_MOTION } from '../../content/animations';
import { MOTOR } from '../controller/character-motor';
import { approach } from '../controller/ground-speed';
import { Animator, courseOf, emptyAnimatorInput } from './animator';
import { buildClipLibrary } from './clip-library';
import { NEUTRAL_STYLE } from './motion-style';
import { Pose } from './pose';
import { poseJoints } from './pose-fk';

const library = buildClipLibrary(ANIMATION_CLIPS, PROCEDURAL_MOTION);
const DT = 1 / 120;
const DEG = Math.PI / 180;
/** Underside of the foot, seen from the ankle: heel and ball. */
const SOLE = [new THREE.Vector3(0, -0.08, -0.05), new THREE.Vector3(0, -0.08, 0.128)];

const WAYS: [name: string, course: number][] = [
  ['ahead', 0],
  ['ahead and left', 45],
  ['left', 90],
  ['back and left', 135],
  ['back', 180],
  ['back and right', -135],
  ['right', -90],
  ['ahead and right', -45],
];

interface Walked {
  /** How far a standing foot moved over the ground during its worst step (m), and how high it floated. */
  slip: number;
  floats: number;
  steps: number;
  /** Turn of the chest away from where the body faces (deg, worst). */
  chest: number;
}

/**
 * Moves somebody who faces +Z at a constant velocity and watches both feet while they stand: from the moment they are
 * flat (0.2 of the stance) to just before they push off. A foot stands still if its heel or its ball does.
 */
function move(courseDeg: number, speed: number, stance: number, crouched = false): Walked {
  const animator = new Animator(library, { style: { ...NEUTRAL_STYLE, shiftEvery: 1e6 } });
  const input = emptyAnimatorInput();
  const pose = new Pose();
  input.speed = speed;
  input.course = courseDeg * DEG;
  input.crouched = crouched;
  const root = new THREE.Vector3();
  const seen: Walked = { slip: 0, floats: 0, steps: 0, chest: 0 };
  const from = [null, null] as (THREE.Vector3[] | null)[];
  const drift = [
    [0, 0],
    [0, 0],
  ];
  const facing = new THREE.Vector3();
  for (let t = 0; t < 8; t += DT) {
    animator.update(input, DT, pose);
    root.x += Math.sin(courseDeg * DEG) * speed * DT;
    root.z += Math.cos(courseDeg * DEG) * speed * DT;
    if (t < 2) continue;
    const joints = poseJoints(pose, root);
    facing.set(0, 0, 1).applyQuaternion(joints.rotation.chest);
    seen.chest = Math.max(seen.chest, Math.abs(Math.atan2(facing.x, facing.z)) / DEG);
    for (const foot of [0, 1]) {
      const bone = foot === 0 ? 'footL' : 'footR';
      const u = ((animator.gaitPhase + foot * 0.5) % 1) / stance;
      if (u < 0.2 || u > 0.92) {
        if (from[foot]) {
          seen.slip = Math.max(seen.slip, Math.min(...drift[foot]));
          seen.steps++;
        }
        from[foot] = null;
        continue;
      }
      const sole = SOLE.map((p) =>
        p.clone().applyQuaternion(joints.rotation[bone]).add(joints.position[bone]),
      );
      seen.floats = Math.max(seen.floats, Math.min(...sole.map((p) => Math.abs(p.y))));
      const start = from[foot];
      if (!start) {
        from[foot] = sole;
        drift[foot].fill(0);
        continue;
      }
      sole.forEach((p, k) => {
        drift[foot][k] = Math.max(drift[foot][k], Math.hypot(p.x - start[k].x, p.z - start[k].z));
      });
    }
  }
  return seen;
}

describe('REG-C03: movement in all directions', () => {
  // Walking, jogging and running, with the share of a cycle for which a foot stands at that speed.
  for (const [gait, speed, stance] of [
    ['walking', 1.4, 0.61],
    ['jogging', 3, 0.38],
    ['running', 4.6, 0.3],
  ] as const) {
    it(`a standing foot stays where it is, ${gait} in eight directions`, () => {
      const slips: Record<string, number> = {};
      for (const [name, course] of WAYS) {
        const seen = move(course, speed, stance);
        expect(seen.steps, `${name}: steps`).toBeGreaterThan(10);
        expect(seen.floats, `${name}: height of the standing foot`).toBeLessThan(0.03);
        // Whoever moves sideways still looks ahead.
        expect(seen.chest, `${name}: turn of the chest`).toBeLessThan(12);
        slips[name] = Math.round(seen.slip * 1000) / 1000;
      }
      expect(Math.max(...Object.values(slips)), JSON.stringify(slips)).toBeLessThan(0.05);
    });
  }

  it('at speeds and in directions in between, and in a crouch', () => {
    const slips: Record<string, number> = {};
    for (const [speed, stance, crouched] of [
      [0.5, 0.61, false],
      [1.6, 0.56, false],
      [2.3, 0.42, false],
      [3.8, 0.3, false],
      [1, 0.6, true],
      [1.8, 0.6, true],
    ] as const) {
      for (const course of [20, 65, 110, 160, -20, -65, -110, -160]) {
        const seen = move(course, speed, stance, crouched);
        slips[`${speed} m/s toward ${course}°${crouched ? ', crouched' : ''}`] = seen.slip;
      }
    }
    const worst = Object.entries(slips).sort((a, b) => b[1] - a[1]);
    expect(worst[0][1], JSON.stringify(worst.slice(0, 3))).toBeLessThan(0.05);
  });

  it('changing direction, the pose never jumps', () => {
    const animator = new Animator(library, { style: { ...NEUTRAL_STYLE, shiftEvery: 1e6 } });
    const input = emptyAnimatorInput();
    const pose = new Pose();
    const last = new Pose();
    const velocity = { x: 0, z: 0 };
    let fastest = 0;
    let steady = 0;
    for (let t = 0; t < 12; t += DT) {
      // Two seconds straight ahead, then another way every half second, at a jog; as fast as the motor turns people round.
      const way = t < 2 ? 0 : WAYS[Math.floor(t * 2) % 8][1] * DEG;
      approach(velocity, 3 * Math.sin(way), 3 * Math.cos(way), MOTOR.groundAccel * DT);
      input.speed = Math.hypot(velocity.x, velocity.z);
      input.course = courseOf(velocity.x, velocity.z, 0);
      animator.update(input, DT, pose);
      if (t > 1) {
        for (let bone = 0; bone < pose.rot.length; bone += 4) {
          const dot = [0, 1, 2, 3].reduce((sum, k) => sum + pose.rot[bone + k] * last.rot[bone + k], 0);
          const turned = (2 * Math.acos(Math.min(1, Math.abs(dot)))) / DEG;
          if (t < 2) steady = Math.max(steady, turned);
          else fastest = Math.max(fastest, turned);
        }
      }
      last.copy(pose);
    }
    // Per 1/120 s: no joint turns much faster than the knees do in a steady jog.
    expect(fastest, `steady ${steady}`).toBeLessThan(steady * 2.2);
  });
});
