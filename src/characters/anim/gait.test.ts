import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { GAITS } from '../../content/animations';
import { Blend1D } from './blend-1d';
import { buildClipLibrary } from './clip-library';
import { synthesizeGait } from './gait';
import { Pose } from './pose';
import { poseJoints } from './pose-fk';

/** Sole point under the ball of the left foot (the stance pivot from foot-flat to toe-off). */
function leftBall(pose: Pose, rootZ: number): THREE.Vector3 {
  const joints = poseJoints(pose, new THREE.Vector3(0, 0, rootZ));
  return joints.position.footL
    .clone()
    .add(new THREE.Vector3(0, -0.08, 0.128).applyQuaternion(joints.rotation.footL));
}

describe('gait synthesis', () => {
  it('builds every gait reachable, with planted stance feet and clear swing toes', () => {
    for (const spec of GAITS) {
      const r = synthesizeGait(spec);
      expect(r.maxSlip, spec.name).toBeLessThan(1e-4);
      expect(r.minClearance, spec.name).toBeGreaterThan(0.003);
      // The pelvis may come down a little below the spec to keep a foot planted, not a lot.
      expect(r.maxLowering, spec.name).toBeLessThan(0.07);
      expect(r.clip.stride).toBe(spec.stride);
    }
  });

  it('keeps a planted foot still in the world at the gait speed (FK, root moving)', () => {
    const lib = buildClipLibrary([], { gaits: GAITS, stances: [], armPoses: [] });
    const pose = new Pose();
    for (const spec of GAITS) {
      const clip = lib[spec.name];
      // The ball of the left foot (toes joint) stays put from foot-flat to just before toe-off.
      const t0 = spec.stance * (spec.foot.flat + 0.02);
      const t1 = spec.stance * 0.97;
      const at = (t: number): THREE.Vector3 => {
        clip.sample(t * clip.duration, pose);
        return leftBall(pose, spec.speed * t * clip.duration);
      };
      const a = at(t0);
      for (let k = 1; k <= 8; k++) {
        const b = at(t0 + ((t1 - t0) * k) / 8);
        // Within key interpolation error (sprint toe-off turns fastest).
        expect(a.distanceTo(b), `${spec.name} ${k}`).toBeLessThan(0.008);
      }
      expect(Math.abs(a.y), spec.name).toBeLessThan(0.006);
    }
  });

  it('matches cadence to speed between gaits, so feet do not slide while blending', () => {
    const lib = buildClipLibrary([], { gaits: GAITS, stances: [], armPoses: [] });
    const points = GAITS.map((g) => ({ clip: lib[g.name], at: g.speed }));
    for (const speed of [1.1, 1.7, 2.4, 3.8, 5.9]) {
      const blend = new Blend1D(points);
      const pose = new Pose();
      const dt = 1 / 240;
      let z = 0;
      // Run into steady state, then track the ball of the left foot over the stance both
      // neighbouring gaits share (foot flat → toe-off).
      const { index, weight } = blend.bracket(speed);
      const lo = GAITS[index];
      const hi = GAITS[Math.min(index + 1, GAITS.length - 1)];
      const from = Math.max(lo.stance * (lo.foot.flat + 0.02), hi.stance * (hi.foot.flat + 0.02));
      const to = Math.min(lo.stance, hi.stance) * 0.95;
      expect(to - from, `speed ${speed} window`).toBeGreaterThan(0.03);
      expect(weight).toBeGreaterThan(0);
      let planted: THREE.Vector3 | null = null;
      let drift = 0;
      for (let i = 0; i < 2400; i++) {
        blend.update(speed, dt, pose);
        z += speed * dt;
        if (i < 1200) continue;
        const foot = leftBall(pose, z);
        const inStance = blend.phase > from && blend.phase < to;
        if (inStance) {
          if (!planted) planted = foot.clone();
          else drift = Math.max(drift, Math.hypot(foot.x - planted.x, foot.z - planted.z));
        } else planted = null;
      }
      expect(drift, `speed ${speed}`).toBeLessThan(0.03);
    }
  });

  it('swings the pelvis like a person: yaw toward the swing leg, shift over the stance foot', () => {
    const walk = synthesizeGait(GAITS.find((g) => g.name === 'walk') ?? GAITS[0]).clip;
    const hips = walk.tracks.hips ?? [];
    // Left heel strike: the left hip forward (yaw negative), pelvis shifting toward +X.
    expect(hips[0][2]).toBeLessThan(-2);
    const shift = walk.hips ?? [];
    const quarter = shift[Math.round(shift.length * 0.3)];
    expect(quarter[1]).toBeGreaterThan(0.01);
  });
});
