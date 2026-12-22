import { describe, expect, it } from 'vitest';
import { ANIMATION_CLIPS, PROCEDURAL_MOTION } from '../../content/animations';
import { Animator, emptyAnimatorInput, type AnimatorInput } from './animator';
import { buildClipLibrary } from './clip-library';
import { NEUTRAL_STYLE, type MotionStyle } from './motion-style';
import { Pose } from './pose';
import { poseJoints } from './pose-fk';

const library = buildClipLibrary(ANIMATION_CLIPS, PROCEDURAL_MOTION);
const DT = 1 / 60;

function run(animator: Animator, input: AnimatorInput, seconds: number, out: Pose): void {
  for (let t = 0; t < seconds; t += DT) animator.update(input, DT, out);
}

function angleX(
  pose: Pose,
  bone: 'hips' | 'upperLegL' | 'lowerLegL' | 'spine' | 'lowerArmR' | 'chest',
): number {
  const [x, , , w] = pose.quat(bone);
  return (2 * Math.atan2(x, w) * 180) / Math.PI;
}

/** A style that never shifts its weight on its own (isolates other effects). */
const STILL: MotionStyle = { ...NEUTRAL_STYLE, shiftEvery: 1e6 };

/** Sideways tilt of the head (deg, + = toward the character's left) in the model frame. */
function headLean(pose: Pose): number {
  const j = poseJoints(pose).position;
  return (Math.atan2(j.head.x - j.hips.x, j.head.y - j.hips.y) * 180) / Math.PI;
}

describe('Animator', () => {
  it('picks the base state from the motor mode', () => {
    const a = new Animator(library);
    const out = new Pose();
    const input = emptyAnimatorInput();
    const cases: [AnimatorInput['mode'], boolean, string][] = [
      ['ground', false, 'locomotion'],
      ['ground', true, 'crouch'],
      ['air', false, 'air'],
      ['swim', false, 'swim'],
      ['climb', false, 'climb'],
      ['dead', false, 'dead'],
    ];
    for (const [mode, crouched, state] of cases) {
      input.mode = mode;
      input.crouched = crouched;
      a.update(input, DT, out);
      expect(a.state).toBe(state);
    }
  });

  it('crossfades instead of popping between states', () => {
    const a = new Animator(library);
    const out = new Pose();
    const input = emptyAnimatorInput();
    run(a, input, 1, out);
    const standing = angleX(out, 'upperLegL');
    input.crouched = true;
    a.update(input, DT, out);
    const firstFrame = angleX(out, 'upperLegL');
    // One frame into the 0.25 s fade the thigh has barely moved toward the crouch (≈ −74°).
    expect(Math.abs(firstFrame - standing)).toBeLessThan(5);
    run(a, input, 0.5, out);
    expect(angleX(out, 'upperLegL')).toBeLessThan(-60);
  });

  it('blends locomotion by speed (sprint leans further forward than walk)', () => {
    // Lean of the trunk = pelvis tilt + spine + chest (the gaits tilt the pelvis too).
    const lean = (pose: Pose): number => angleX(pose, 'hips') + angleX(pose, 'spine') + angleX(pose, 'chest');
    const walk = new Animator(library);
    const sprint = new Animator(library);
    const out = new Pose();
    const input = emptyAnimatorInput();
    input.speed = 1.6;
    let walkLean = 0;
    for (let i = 0; i < 120; i++) {
      walk.update(input, DT, out);
      walkLean += lean(out);
    }
    input.speed = 7.2;
    let sprintLean = 0;
    for (let i = 0; i < 120; i++) {
      sprint.update(input, DT, out);
      sprintLean += lean(out);
    }
    expect(sprintLean / 120).toBeGreaterThan(walkLean / 120 + 5);
  });

  it('a hard landing crouches briefly, then recovers', () => {
    const a = new Animator(library);
    const out = new Pose();
    const input = emptyAnimatorInput();
    run(a, input, 1, out);
    const before = angleX(out, 'lowerLegL');
    a.land(14);
    run(a, input, 0.13, out);
    expect(angleX(out, 'lowerLegL')).toBeGreaterThan(before + 40);
    run(a, input, 0.6, out);
    expect(Math.abs(angleX(out, 'lowerLegL') - before)).toBeLessThan(10);
  });

  it('the aim layer raises the fists without touching the legs and fades out again', () => {
    const a = new Animator(library);
    const out = new Pose();
    const input = emptyAnimatorInput();
    run(a, input, 1, out);
    const legBefore = angleX(out, 'upperLegL');
    input.aiming = true;
    run(a, input, 0.5, out);
    expect(a.aimBlend).toBe(1);
    expect(angleX(out, 'lowerArmR')).toBeLessThan(-100);
    expect(Math.abs(angleX(out, 'upperLegL') - legBefore)).toBeLessThan(3);
    input.aiming = false;
    run(a, input, 0.5, out);
    expect(a.aimBlend).toBe(0);
  });

  it('aim pitch bends the spine (looking up leans back)', () => {
    const a = new Animator(library);
    const out = new Pose();
    const input = emptyAnimatorInput();
    input.aiming = true;
    run(a, input, 0.5, out);
    const level = angleX(out, 'chest');
    input.aimPitch = 0.6;
    a.update(input, DT, out);
    expect(angleX(out, 'chest')).toBeLessThan(level - 8);
  });

  it('flinch is additive and short-lived', () => {
    const a = new Animator(library);
    const out = new Pose();
    const input = emptyAnimatorInput();
    run(a, input, 1, out);
    const before = angleX(out, 'spine');
    a.flinch(1);
    run(a, input, 0.1, out);
    expect(angleX(out, 'spine')).toBeLessThan(before - 4);
    run(a, input, 0.5, out);
    expect(Math.abs(angleX(out, 'spine') - before)).toBeLessThan(2.5);
  });

  it('a head shot from the front snaps the head back, then it settles', () => {
    const a = new Animator(library, { style: STILL });
    const out = new Pose();
    const input = emptyAnimatorInput();
    run(a, input, 1, out);
    const before = poseJoints(out).position.head.clone();
    a.hitReact('head', 1, 0, 1);
    run(a, input, 0.08, out);
    // Model frame: +Z forward.
    expect(poseJoints(out).position.head.z).toBeLessThan(before.z - 0.03);
    run(a, input, 0.6, out);
    expect(poseJoints(out).position.head.distanceTo(before)).toBeLessThan(0.012);
  });

  it('a torso shot from the left side rocks the chest to the right', () => {
    const a = new Animator(library, { style: STILL });
    const out = new Pose();
    const input = emptyAnimatorInput();
    run(a, input, 1, out);
    const before = poseJoints(out).position.neck.clone();
    // Travelling toward the body's right (−left): +X is the character's left.
    a.hitReact('torso', 0, -1, 1);
    run(a, input, 0.08, out);
    expect(poseJoints(out).position.neck.x).toBeLessThan(before.x - 0.02);
  });

  it('a leg shot buckles that knee and drops that side', () => {
    const a = new Animator(library, { style: STILL });
    const out = new Pose();
    const input = emptyAnimatorInput();
    run(a, input, 1, out);
    const hips = out.hips[1];
    a.hitReact('legL', 1, 0, 1);
    run(a, input, 0.08, out);
    const knee = (bone: 'lowerLegL' | 'lowerLegR'): number => {
      const [x, , , w] = out.quat(bone);
      return (2 * Math.atan2(x, w) * 180) / Math.PI;
    };
    expect(knee('lowerLegL')).toBeGreaterThan(knee('lowerLegR') + 12);
    expect(out.hips[1]).toBeLessThan(hips - 0.01);
  });

  it('collapsing sinks the pelvis over bent knees with the feet kept under the body', () => {
    const a = new Animator(library, { style: STILL });
    const out = new Pose();
    const input = emptyAnimatorInput();
    run(a, input, 1, out);
    const standing = poseJoints(out).position;
    const hipsY = standing.hips.y;
    const foot = standing.footL.clone();
    a.collapse = 1;
    run(a, input, 0.1, out);
    const slumped = poseJoints(out).position;
    expect(hipsY - slumped.hips.y).toBeGreaterThan(0.15);
    expect(Math.abs(slumped.footL.y - foot.y)).toBeLessThan(0.05);
    expect(Math.abs(slumped.footL.z - foot.z)).toBeLessThan(0.1);
    // The head drops forward of the hips.
    expect(slumped.head.z).toBeGreaterThan(slumped.hips.z);
  });

  it('foot planting only applies on the ground once a fade completes', () => {
    const a = new Animator(library);
    const out = new Pose();
    const input = emptyAnimatorInput();
    run(a, input, 0.5, out);
    expect(a.footPlanting).toBe(1);
    input.mode = 'air';
    a.update(input, DT, out);
    expect(a.footPlanting).toBe(0);
  });

  it('shifts its weight between stances while standing', () => {
    const a = new Animator(library, { style: { ...NEUTRAL_STYLE, shiftEvery: 4 } });
    const out = new Pose();
    const input = emptyAnimatorInput();
    let left = 0;
    let right = 0;
    for (let t = 0; t < 60; t += DT) {
      a.update(input, DT, out);
      if (out.hips[0] > 0.03) left++;
      if (out.hips[0] < -0.03) right++;
    }
    expect(left).toBeGreaterThan(60);
    expect(right).toBeGreaterThan(60);
  });

  it('settles the arms into the idle habit and frees them to walk', () => {
    const a = new Animator(library, { style: { ...STILL, idleArms: 'folded' } });
    const out = new Pose();
    const input = emptyAnimatorInput();
    run(a, input, 0.5, out);
    expect(Math.abs(angleX(out, 'lowerArmR'))).toBeLessThan(30);
    run(a, input, 3, out);
    expect(Math.abs(angleX(out, 'lowerArmR'))).toBeGreaterThan(60);
    input.speed = 1.4;
    run(a, input, 1, out);
    expect(Math.abs(angleX(out, 'lowerArmR'))).toBeLessThan(45);
  });

  it('breathes deeper after a sprint', () => {
    const a = new Animator(library, { style: STILL });
    const out = new Pose();
    const input = emptyAnimatorInput();
    const chestRange = (): number => {
      let lo = Infinity;
      let hi = -Infinity;
      for (let t = 0; t < 6; t += DT) {
        a.update(input, DT, out);
        lo = Math.min(lo, angleX(out, 'chest'));
        hi = Math.max(hi, angleX(out, 'chest'));
      }
      return hi - lo;
    };
    run(a, input, 2, out);
    const calm = chestRange();
    expect(calm).toBeGreaterThan(0.3);
    input.speed = 7.2;
    run(a, input, 10, out);
    input.speed = 0;
    run(a, input, 1, out);
    expect(chestRange()).toBeGreaterThan(calm * 1.6);
  });

  it('leans into turns', () => {
    const lean = (turn: number): number => {
      const a = new Animator(library, { style: STILL });
      const out = new Pose();
      const input = emptyAnimatorInput();
      input.speed = 3;
      run(a, input, 1, out);
      let sum = 0;
      let n = 0;
      for (let t = 0; t < 1.5; t += DT) {
        input.heading += turn * DT;
        a.update(input, DT, out);
        sum += headLean(out);
        n++;
      }
      return sum / n;
    };
    // Turning left (heading increasing) tips the body toward the left (+X).
    expect(lean(1.2)).toBeGreaterThan(lean(0) + 1.5);
    expect(lean(-1.2)).toBeLessThan(lean(0) - 1.5);
  });

  it("swings the arms by the person's style", () => {
    const range = (armSwing: number): number => {
      const a = new Animator(library, { style: { ...STILL, armSwing } });
      const out = new Pose();
      const input = emptyAnimatorInput();
      input.speed = 1.4;
      run(a, input, 1, out);
      let lo = Infinity;
      let hi = -Infinity;
      for (let t = 0; t < 2; t += DT) {
        a.update(input, DT, out);
        const z = poseJoints(out).position.handL.z;
        lo = Math.min(lo, z);
        hi = Math.max(hi, z);
      }
      return hi - lo;
    };
    expect(range(1.4)).toBeGreaterThan(range(0.6) * 1.8);
  });
});
