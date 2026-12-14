import { DEFAULT_BODY, restOffsets, type BoneName } from '../rig/skeleton-def';
import type { ClipDef, Key } from './clip';
import { add, eulerDeg, len, qEuler, qInv, qMul, qRotate, solveLegWorld, sub, type V3 } from './quat-math';

/**
 * Standing stance synthesis: a relaxed idle with the weight even or on one leg (contrapposto: the
 * pelvis shifts over the weight foot and drops on the free side, the free knee bends, the
 * shoulders tilt against the hips, the arms hang plumb), slowly swaying as people do. Feet stay
 * planted: the legs are solved with two-bone IK from the pelvis to fixed foot placements.
 */
export interface StanceSpec {
  name: string;
  /** Loop length (s): one slow postural sway. */
  duration: number;
  /** Weight over the left (1) or right (−1) foot; 0 = even. */
  weight: number;
  feet: {
    /** Distance between the ankles (m) and toe-out (deg). */
    width: number;
    toeOut: number;
    /** Free foot (the unweighted one): forward (m), farther out (m), extra toe-out (deg). */
    freeForward: number;
    freeOut: number;
    freeToeOut: number;
  };
  pelvis: {
    /** Toward the weight foot at full weight (m), free side drop (deg), free hip forward (deg). */
    shift: number;
    roll: number;
    yaw: number;
    /** Forward tilt (deg) and a lowering from the rest height (m, ≤ 0). */
    tilt: number;
    drop: number;
  };
  /** Postural sway amplitude over the loop: front-back and sideways (m). */
  sway: [number, number];
  trunk: {
    /** Forward lean (deg) and shoulder tilt against the hip roll (fraction of it). */
    lean: number;
    counter: number;
  };
  arms: {
    /** Abduction (deg), forward hang (deg) and elbow bend (deg). */
    out: number;
    forward: number;
    elbow: number;
  };
}

/** Synthesised clip plus diagnostics (for tests). */
export interface StanceResult {
  clip: ClipDef;
  /** Largest distance of an ankle from its planted target after IK (m). */
  maxSlip: number;
}

const SAMPLES = 24;
/** Ankle height above the ground with the foot flat (reference skeleton). */
const ANKLE_Y = 0.08;

export function synthesizeStance(spec: StanceSpec): StanceResult {
  const rest = restOffsets(DEFAULT_BODY);
  const hipsRest: V3 = [...rest.hips];
  const L1 = -rest.lowerLegL[1];
  const L2 = -rest.footL[1];
  const w = Math.max(-1, Math.min(1, spec.weight));
  const side = w >= 0 ? 1 : -1;
  const amount = Math.abs(w);
  const f = spec.feet;
  const p = spec.pelvis;
  const legs = [
    { side: 1, joint: rest.upperLegL, bones: ['upperLegL', 'lowerLegL', 'footL', 'toesL'] },
    { side: -1, joint: rest.upperLegR, bones: ['upperLegR', 'lowerLegR', 'footR', 'toesR'] },
  ] as const;
  // Planted feet: the free one a little forward and out, turned out more.
  const feet = legs.map((leg) => {
    const free = amount > 0 && leg.side !== side ? amount : 0;
    const yawDeg = leg.side * (f.toeOut + f.freeToeOut * free);
    return {
      ankle: [leg.side * (f.width / 2 + f.freeOut * free), ANKLE_Y, f.freeForward * free] as V3,
      yaw: qEuler(0, yawDeg, 0),
    };
  });
  // Pelvis: hip roll raises the weight side (Z+ raises the left), the free hip comes forward
  // (Y+ brings the right hip forward).
  const roll = side * p.roll * amount;
  const yaw = side * p.yaw * amount;
  const rot = qEuler(p.tilt, yaw, roll);

  const tracks: Partial<Record<BoneName, Key[]>> = {};
  const push = (bone: BoneName, t: number, e: V3): void => {
    (tracks[bone] ??= []).push([t, e[0], e[1], e[2]]);
  };
  const hipsKeys: Key[] = [];
  let maxSlip = 0;
  for (let i = 0; i < SAMPLES; i++) {
    // Keys are in normalised time (the loop wraps back to the first).
    const t = i / SAMPLES;
    const a = 2 * Math.PI * t;
    const swayZ = spec.sway[0] * (Math.sin(a) + 0.3 * Math.sin(3 * a + 1));
    const swayX = spec.sway[1] * (Math.sin(2 * a + 0.6) * 0.6 + Math.sin(a + 2) * 0.4);
    const x = side * p.shift * amount + swayX;
    // Highest pelvis that keeps both feet reachable (the weight leg straightens, never floats).
    let y = p.drop;
    for (let k = 0; k < 2; k++) {
      const off = qRotate(rot, legs[k].joint);
      const dx = feet[k].ankle[0] - (x + off[0]);
      const dz = feet[k].ankle[2] - (swayZ + off[2]);
      const reach = L1 + L2 - 0.0004;
      const maxHip = feet[k].ankle[1] + Math.sqrt(Math.max(0, reach * reach - dx * dx - dz * dz));
      y = Math.min(y, maxHip - (hipsRest[1] + off[1]));
    }
    hipsKeys.push([t, x, y, swayZ]);
    push('hips', t, [p.tilt, yaw, roll]);
    const hips: V3 = [hipsRest[0] + x, hipsRest[1] + y, hipsRest[2] + swayZ];
    legs.forEach((leg, k) => {
      const joint = add(hips, qRotate(rot, leg.joint));
      const foot = feet[k];
      const solved = solveLegWorld(
        joint,
        foot.ankle,
        L1,
        L2,
        qRotate(foot.yaw, [0, 0, 1]),
        qRotate(qMul(rot, foot.yaw), [1, 0, 0]),
      );
      maxSlip = Math.max(maxSlip, len(sub(solved.ankle, foot.ankle)));
      push(leg.bones[0], t, eulerDeg(qMul(qInv(rot), solved.thigh)));
      push(leg.bones[1], t, eulerDeg(qMul(qInv(solved.thigh), solved.shin)));
      push(leg.bones[2], t, eulerDeg(qMul(qInv(solved.shin), foot.yaw)));
      push(leg.bones[3], t, [0, 0, 0]);
    });
    // Trunk: undo the pelvis tilt, lean, and tilt the shoulders against the hips; the head level.
    const lean = spec.trunk.lean;
    const shoulders = -roll * (1 + spec.trunk.counter);
    push('spine', t, [lean * 0.45 - p.tilt * 0.5, -yaw * 0.5, shoulders * 0.55]);
    push('chest', t, [lean * 0.55 - p.tilt * 0.5, -yaw * 0.5, shoulders * 0.45]);
    const chestRoll = roll + shoulders;
    push('neck', t, [-lean * 0.45, 0, -chestRoll * 0.4]);
    push('head', t, [-lean * 0.45, 0, -chestRoll * 0.6]);
    // Arms hang plumb from the tilted shoulders.
    const arms = spec.arms;
    for (const s of [1, -1] as const) {
      const L = s > 0;
      push(L ? 'upperArmL' : 'upperArmR', t, [-arms.forward, 0, s * arms.out - chestRoll]);
      push(L ? 'lowerArmL' : 'lowerArmR', t, [-arms.elbow, 0, 0]);
      push(L ? 'handL' : 'handR', t, [-6, 0, s * 4]);
    }
  }
  const clip: ClipDef = { name: spec.name, duration: spec.duration, loop: true, tracks, hips: hipsKeys };
  return { clip, maxSlip };
}

/**
 * An idle arm pose (hands in pockets, behind the back, arms folded) solved by IK from wrist
 * targets on the reference body standing upright: an overlay for the arms and shoulders.
 */
export interface ArmPoseSpec {
  name: string;
  /** Per side: wrist target (model space, m), elbow pole direction, hand Euler (deg). */
  left: ArmTarget;
  right: ArmTarget;
  /** Shoulder girdle (clavicleL Euler, deg; mirrored for the right). */
  clavicle: V3;
}

export interface ArmTarget {
  wrist: V3;
  pole: V3;
  hand: V3;
}

/** Synthesised arm overlay plus the wrist error after IK (m, for tests). */
export function synthesizeArmPose(spec: ArmPoseSpec): { clip: ClipDef; maxError: number } {
  const rest = restOffsets(DEFAULT_BODY);
  const shoulderY = rest.hips[1] + rest.spine[1] + rest.chest[1];
  const tracks: Partial<Record<BoneName, Key[]>> = {};
  let maxError = 0;
  for (const s of [1, -1] as const) {
    const L = s > 0;
    const target = L ? spec.left : spec.right;
    const clavicleEuler: V3 = [spec.clavicle[0], s * spec.clavicle[1], s * spec.clavicle[2]];
    const clavicleW = qEuler(...clavicleEuler);
    const clavicle = L ? rest.clavicleL : rest.clavicleR;
    const upper = L ? rest.upperArmL : rest.upperArmR;
    const shoulder = add([clavicle[0], shoulderY + clavicle[1], clavicle[2]], qRotate(clavicleW, upper));
    const upperLength = -rest.lowerArmL[1];
    const foreLength = -rest.handL[1];
    const solved = solveLegWorld(shoulder, target.wrist, upperLength, foreLength, target.pole, [1, 0, 0], -1);
    maxError = Math.max(maxError, len(sub(solved.ankle, target.wrist)));
    const key = (e: V3): Key[] => [[0, e[0], e[1], e[2]]];
    tracks[L ? 'clavicleL' : 'clavicleR'] = key(clavicleEuler);
    tracks[L ? 'upperArmL' : 'upperArmR'] = key(eulerDeg(qMul(qInv(clavicleW), solved.thigh)));
    tracks[L ? 'lowerArmL' : 'lowerArmR'] = key(eulerDeg(qMul(qInv(solved.thigh), solved.shin)));
    tracks[L ? 'handL' : 'handR'] = key(target.hand);
  }
  return { clip: { name: spec.name, duration: 1, loop: true, tracks }, maxError };
}
