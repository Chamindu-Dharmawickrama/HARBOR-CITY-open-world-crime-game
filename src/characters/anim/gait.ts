import { DEFAULT_BODY, restOffsets, type BoneName } from '../rig/skeleton-def';
import type { ClipDef, Key } from './clip';
import {
  add,
  eulerDeg,
  len,
  qEuler,
  qInv,
  qMul,
  qRotate,
  scale,
  smooth,
  solveLegWorld,
  sub,
  wrap,
  type Q,
  type V3,
} from './quat-math';

/**
 * Gait synthesis: builds a locomotion cycle (walk, run, sprint …) from foot trajectories instead
 * of hand-keyed joint angles, so a foot on the ground stays where it is at the cycle's speed.
 *
 * Per foot, in the body frame (the ground slides back at `speed`): a stance phase that rolls
 * heel → flat → ball (rockers) with the toes kept flat while the heel rises, then a swing phase
 * (minimum-jerk path from toe-off to the next contact, lifted to clear the ground). The pelvis
 * bobs, shifts over the stance foot, rotates toward the swinging leg and drops on its side; the
 * pelvis height is lowered wherever a stance leg could not reach the ground. Each leg is then
 * solved by two-bone IK in 3D (knee toward the toes) and expressed in its parent's frame, so the
 * pelvis motion never drags the planted foot. The thorax counter-rotates, the head stays level
 * and the arms swing opposite to the legs with a small lag.
 *
 * A gait may travel in any `direction` as seen from the pelvis. The two feet then keep to tracks beside each other along
 * that direction: going sideways, the foot that follows passes in front of the other one.
 *
 * Built once at load for the reference 1.8 m skeleton (a taller or shorter body plays the same
 * angles; the animator scales the cadence by height so the stride still matches the speed).
 */
export interface GaitSpec {
  name: string;
  /** Ground speed of the cycle (m/s, reference body). */
  speed: number;
  /** Stride: distance covered in one cycle (two steps), m. */
  stride: number;
  /** Fraction of the cycle each foot is on the ground (walk ≈ 0.6, run < 0.5). */
  stance: number;
  /** Way of travel as seen from the pelvis (deg, + = to the left, 180 = backward); straight ahead if left out. */
  direction?: number;
  /** One of the gaits for moving in a crouch. */
  crouched?: boolean;
  /** Sparing a hurt leg. `stance` and `foot` are then those of the good one. */
  limp?: LimpSpec;
  pelvis: {
    /** Height offset from standing at the top of the bob (m, ≤ 0) and bob amplitude (m). */
    drop: number;
    bob: number;
    /** Cycle time of the highest point (walk: mid-stance; run: mid-flight). */
    high: number;
    /** Forward tilt (deg), yaw toward the swing leg (deg), roll (swing side drops, deg), sideways shift over the stance foot (m). */
    tilt: number;
    yaw: number;
    roll: number;
    shift: number;
  };
  foot: {
    /** Foot pitch at contact (deg, + toes up = heel strike, − = landing on the ball). */
    contact: number;
    /** Stance fraction where the foot is flat, and where the heel starts to rise. */
    flat: number;
    heelRise: number;
    /** Pitch at toe-off (deg, toes down); below 0 the heel leaves last, with the toes up (walking backward). */
    toeOff: number;
    /** Heel (or ball, for a forefoot landing) ahead of the pelvis at contact (m). */
    reach: number;
    /** Swing: ankle lift above the straight path (m) and when it peaks (swing fraction). */
    lift: number;
    liftAt: number;
    /** Distance between the two ankle tracks (m) and toe-out (deg). */
    width: number;
    toeOut: number;
    /** The swinging foot is carried level over the ground (sideways, backward, in a crouch); else it hangs from the shin. */
    level?: boolean;
  };
  trunk: {
    /** Forward lean of the spine + chest (deg). */
    lean: number;
    /** Thorax yaw against the pelvis (fraction of the pelvis yaw, opposite way). */
    counter: number;
    /** Extra forward lean at the bottom of each bob (deg). */
    bounce: number;
  };
  arms: {
    /** Shoulder swing amplitude and mean (deg, + = forward). */
    swing: number;
    mean: number;
    /** Elbow bend (deg) and the extra bend at the front of the swing. */
    elbow: number;
    elbowSwing: number;
    /** Abduction (deg) and lag behind the opposite leg (cycle fraction). */
    out: number;
    lag: number;
  };
}

/** The hurt leg bears the weight for a short moment only: the good one hurries to come down, and the trunk leans over it. */
export interface LimpSpec {
  /** 1 = the left leg is hurt, −1 = the right one. */
  side: 1 | -1;
  /** Fraction of the cycle the hurt foot is on the ground, and from its contact to that of the good foot. */
  stance: number;
  gap: number;
  /** The hurt foot: how far ahead it lands (m), and its pitch at contact and at toe-off (deg): no push-off. */
  reach: number;
  contact: number;
  toeOff: number;
  /** Lean of the trunk (deg) and drop of the pelvis (m) while the hurt leg stands. */
  lurch: number;
  dip: number;
}

/** Synthesised clip plus diagnostics (for tests). */
export interface GaitResult {
  clip: ClipDef;
  /** Most the pelvis had to come down below the spec's bob to keep a stance foot planted (m). */
  maxLowering: number;
  /** Largest residual of a stance ankle from its target after IK (m; 0 = planted). */
  maxSlip: number;
  /** Lowest point of the toes above the ground during swing (m). */
  minClearance: number;
}

const SAMPLES = 48;
/** Foot points in the ankle frame (reference metres): heel and ball contacts on the sole. */
const HEEL: V3 = [0, -0.08, -0.05];
const BALL: V3 = [0, -0.08, 0.128];
/** Keep the stance knee from locking straight (m of reach kept in reserve: ≈ 5° of knee bend). */
const REACH_MARGIN = 0.0012;
/** From the heel to the ball. */
const SOLE_LENGTH = BALL[2] - HEEL[2];
/** Going sideways the feet are centred under the hips: heels this far back, each foot this far out on its own side (m). */
const HEELS_BACK = 0.07;
const APART = 0.07;
/** Tip of the toes in the toes-bone frame (for swing clearance). */
const TOE_TIP: V3 = [0, -0.015, 0.065];

interface FootState {
  ankle: V3;
  /** Foot pitch (deg, + toes down) and toes bend (deg, − up). */
  pitch: number;
  toes: number;
  stance: boolean;
  /** Swing progress 0..1 (stance: −1). */
  swing?: number;
}

interface Course {
  /** The way of travel and the way from the right foot's track to the left one's (x, z). */
  along: readonly [number, number];
  across: readonly [number, number];
}

/** The directions of a gait. Turning from forward to backward, the feet change which of them passes in front at 90°. */
function courseOf(spec: GaitSpec): Course {
  const a = ((spec.direction ?? 0) * Math.PI) / 180;
  const sin = Math.sin(a);
  const cos = Math.cos(a);
  const backward = Math.abs(spec.direction ?? 0) > 90;
  return { along: [sin, cos], across: backward ? [-cos, sin] : [cos, -sin] };
}

/** Ankle and foot pose of one foot (side 1 = left) at local phase τ (0 = its contact), toe-out ψ. */
function footAt(spec: GaitSpec, course: Course, tau: number, side: 1 | -1, yaw: Q): FootState {
  const f = spec.foot;
  const { along, across } = course;
  const sideways = Math.abs(along[0]);
  const lateral = (side * f.width) / 2;
  const trackX = lateral * across[0] + side * APART * sideways;
  const trackZ = lateral * across[1] - HEELS_BACK * sideways;
  const beta = spec.stance;
  const stanceAt = (u: number): FootState => {
    const travel = spec.stride * u * beta;
    const contactPitch = -f.contact; // toes up → negative pitch
    let pitch: number;
    let pivot: V3;
    if (u < f.flat) {
      pitch = contactPitch * (1 - smooth(u / f.flat));
      pivot = contactPitch < 0 ? HEEL : BALL;
    } else if (u < f.heelRise) {
      pitch = 0;
      pivot = HEEL;
    } else {
      // The heel rises faster and faster up to toe-off (the push-off), so the knee keeps bending.
      const x = (u - f.heelRise) / (1 - f.heelRise);
      pitch = f.toeOff * x * x;
      pivot = f.toeOff < 0 ? HEEL : BALL;
    }
    // Ground point of the pivot: the heel (or ball) track slides back with the ground.
    const gone = f.reach - travel;
    const heelX = trackX + along[0] * gone;
    const heelZ = trackZ + along[1] * gone - (contactPitch < 0 ? 0 : SOLE_LENGTH);
    const ground = qRotate(yaw, [0, 0, pivot === HEEL ? 0 : SOLE_LENGTH]);
    const pivotWorld: V3 = [heelX + ground[0], 0, heelZ + ground[2]];
    const local = qRotate(qMul(yaw, qEuler(pitch, 0, 0)), pivot);
    return {
      ankle: sub(pivotWorld, local),
      pitch,
      toes: pivot === BALL && pitch > 0 ? -pitch : 0,
      stance: true,
    };
  };
  if (tau < beta) return stanceAt(tau / beta);
  const s = (tau - beta) / (1 - beta);
  const from = stanceAt(1);
  const to = stanceAt(0);
  // Hermite path that leaves toe-off and arrives at contact with the stance foot's own velocity
  // (no jerk at either end), lifted to clear the ground.
  const e = 1e-3;
  // (Arriving at a fraction of the ground speed: the foot paws back without overreaching.)
  const v0 = scale(sub(from.ankle, stanceAt(1 - e).ankle), (0.6 * (1 - beta)) / (e * beta));
  const v1 = scale(sub(stanceAt(e).ankle, to.ankle), (0.4 * (1 - beta)) / (e * beta));
  const s2 = s * s;
  const s3 = s2 * s;
  const h00 = 2 * s3 - 3 * s2 + 1;
  const h10 = s3 - 2 * s2 + s;
  const h01 = -2 * s3 + 3 * s2;
  const h11 = s3 - s2;
  const p = Math.log(0.5) / Math.log(Math.max(0.05, Math.min(0.95, f.liftAt)));
  const lift = f.lift * Math.sin(Math.PI * s ** p) ** 2;
  const ankle: V3 = [0, 0, 0];
  for (let c = 0; c < 3; c++) ankle[c] = h00 * from.ankle[c] + h10 * v0[c] + h01 * to.ankle[c] + h11 * v1[c];
  ankle[1] += lift;
  // The swing foot's angle is set relative to the shin by the caller (pitch unused).
  return { ankle, pitch: 0, toes: from.toes * (1 - smooth(s / 0.3)), stance: false, swing: s };
}

/** Pelvis rotation at cycle time t. */
function pelvisRotation(spec: GaitSpec, t: number): V3 {
  const p = spec.pelvis;
  const rollPeak = spec.stance * 0.25;
  // The hip of the foot that lands turns along the way of travel.
  const yaw = p.yaw * Math.cos(((spec.direction ?? 0) * Math.PI) / 180);
  return [p.tilt, -yaw * Math.cos(2 * Math.PI * t), p.roll * Math.cos(2 * Math.PI * (t - rollPeak))];
}

/** The gait as the hurt leg takes part in it. */
function hurtLeg(spec: GaitSpec, { stance, reach, contact, toeOff }: LimpSpec): GaitSpec {
  return { ...spec, stance, foot: { ...spec.foot, reach, contact, toeOff } };
}

/** How much the hurt leg bears at cycle time t (0..1). */
function sparing({ limp }: GaitSpec, t: number): number {
  if (!limp) return 0;
  const start = limp.side > 0 ? 0 : 1 - limp.gap;
  return Math.max(0, Math.cos(2 * Math.PI * (t - start - limp.stance / 2)));
}

export function synthesizeGait(spec: GaitSpec): GaitResult {
  const rest = restOffsets(DEFAULT_BODY);
  const hipsRest: V3 = [...rest.hips];
  const L1 = -rest.lowerLegL[1];
  const L2 = -rest.footL[1];
  const reach = L1 + L2 - REACH_MARGIN;
  const p = spec.pelvis;
  const course = courseOf(spec);
  const { limp } = spec;
  const own = (side: 1 | -1): GaitSpec => (limp?.side === side ? hurtLeg(spec, limp) : spec);
  const second = !limp ? 0.5 : limp.side > 0 ? limp.gap : 1 - limp.gap;
  const legs = [
    { side: 1, offset: 0, joint: rest.upperLegL, spec: own(1) },
    { side: -1, offset: second, joint: rest.upperLegR, spec: own(-1) },
  ] as const;

  // Pass 1: pelvis height — the bob, lowered wherever a stance leg could not reach its foot.
  const desired: number[] = [];
  const lowered: number[] = [];
  let maxLowering = 0;
  for (let i = 0; i < SAMPLES; i++) {
    const t = i / SAMPLES;
    const dip = limp ? limp.dip * sparing(spec, t) : 0;
    const y = p.drop - p.bob - dip + p.bob * Math.cos(4 * Math.PI * (t - p.high));
    desired.push(y);
    const shift = p.shift * Math.cos(2 * Math.PI * (t - spec.stance / 2));
    const rot = qEuler(...pelvisRotation(spec, t));
    let limit = y;
    for (const leg of legs) {
      const tau = wrap(t - leg.offset);
      const yaw = qEuler(0, leg.side * spec.foot.toeOut, 0);
      const foot = footAt(leg.spec, course, tau, leg.side, yaw);
      const off = qRotate(rot, leg.joint);
      // Hip joint = hips + off; find the highest pelvis y that keeps |ankle − hip| ≤ reach.
      const dx = foot.ankle[0] - (shift * course.across[0] + off[0]);
      const dz = foot.ankle[2] - (shift * course.across[1] + off[2]);
      const horizontal2 = dx * dx + dz * dz;
      if (horizontal2 >= reach * reach) continue;
      const maxHipY = foot.ankle[1] + Math.sqrt(reach * reach - horizontal2);
      const maxY = maxHipY - (hipsRest[1] + off[1]);
      if (maxY < limit) limit = maxY;
    }
    lowered.push(limit);
  }
  // Smooth the lowered curve (periodic), never above the limit.
  const heights = lowered.map((_, i) => {
    let sum = 0;
    let weight = 0;
    for (let k = -3; k <= 3; k++) {
      const w = 4 - Math.abs(k);
      sum += lowered[(i + k + SAMPLES) % SAMPLES] * w;
      weight += w;
    }
    return Math.min(sum / weight, lowered[i]);
  });
  for (let i = 0; i < SAMPLES; i++) maxLowering = Math.max(maxLowering, desired[i] - heights[i]);

  // Pass 2: pose every sample.
  const tracks: Partial<Record<BoneName, Key[]>> = {};
  const push = (bone: BoneName, t: number, e: V3): void => {
    (tracks[bone] ??= []).push([t, e[0], e[1], e[2]]);
  };
  const hipsKeys: Key[] = [];
  let maxSlip = 0;
  let minClearance = Infinity;
  const lean = spec.trunk.lean;
  const heightAt = (t: number): number => {
    const x = wrap(t) * SAMPLES;
    const i = Math.floor(x);
    const f = x - i;
    return heights[i % SAMPLES] * (1 - f) + heights[(i + 1) % SAMPLES] * f;
  };
  const shiftAt = (t: number): number => p.shift * Math.cos(2 * Math.PI * (t - spec.stance / 2));
  /** Solves one leg at cycle time t: local thigh / shin / foot rotations and world frames. */
  const solveLeg = (t: number, leg: (typeof legs)[number]) => {
    const pr = pelvisRotation(spec, t);
    const rot = qEuler(...pr);
    const shift = shiftAt(t);
    const hips: V3 = [
      hipsRest[0] + shift * course.across[0],
      hipsRest[1] + heightAt(t),
      hipsRest[2] + shift * course.across[1],
    ];
    const tau = wrap(t - leg.offset);
    const yaw = qEuler(0, leg.side * spec.foot.toeOut, 0);
    const foot = footAt(leg.spec, course, tau, leg.side, yaw);
    const J = add(hips, qRotate(rot, leg.joint));
    // Knee toward the toes: pole = the foot's forward direction.
    const solved = solveLegWorld(
      J,
      foot.ankle,
      L1,
      L2,
      qRotate(yaw, [0, 0, 1]),
      qRotate(qMul(rot, yaw), [1, 0, 0]),
    );
    const A = solved.ankle;
    const thighW = solved.thigh;
    const shinW = solved.shin;
    const footW = qMul(yaw, qEuler(foot.pitch, 0, 0));
    return {
      foot,
      A,
      shinW,
      thigh: eulerDeg(qMul(qInv(rot), thighW)),
      shin: eulerDeg(qMul(qInv(thighW), shinW)),
      footLocal: eulerDeg(qMul(qInv(shinW), footW)),
    };
  };
  for (let i = 0; i < SAMPLES; i++) {
    const t = i / SAMPLES;
    const shift = shiftAt(t);
    hipsKeys.push([t, shift * course.across[0], heights[i], shift * course.across[1]]);
    const pr = pelvisRotation(spec, t);
    push('hips', t, pr);
    for (const leg of legs) {
      const r = solveLeg(t, leg);
      let footLocal = r.footLocal;
      if (r.foot.stance) maxSlip = Math.max(maxSlip, len(sub(r.A, r.foot.ankle)));
      else {
        // Swing: the ankle eases from its toe-off angle through neutral (a little flexed to
        // clear the toes) to its contact angle — relative to the shin, as a real foot hangs.
        const s = r.foot.swing ?? 0;
        const off = solveLeg(leg.offset + leg.spec.stance - 1e-4, leg).footLocal;
        const on = solveLeg(leg.offset + 1, leg).footLocal;
        const kOff = 1 - smooth(s / 0.45);
        const kOn = smooth((s - 0.5) / 0.5);
        const mid = -8 * Math.sin(Math.PI * Math.min(1, s / 0.85));
        footLocal = [
          off[0] * kOff + on[0] * kOn + mid,
          off[1] * kOff + on[1] * kOn,
          off[2] * kOff + on[2] * kOn,
        ];
        if (spec.foot.level) {
          const pitch = leg.spec.foot.toeOff * kOff - leg.spec.foot.contact * kOn + mid;
          const yaw = qEuler(0, leg.side * spec.foot.toeOut, 0);
          footLocal = eulerDeg(qMul(qInv(r.shinW), qMul(yaw, qEuler(pitch, 0, 0))));
        }
        const footW = qMul(r.shinW, qEuler(...footLocal));
        const toesW = qMul(footW, qEuler(r.foot.toes, 0, 0));
        const tip = add(add(r.A, qRotate(footW, rest.toesL)), qRotate(toesW, TOE_TIP));
        // Mid-swing only: the toes are on the ground at toe-off and contact.
        if (s > 0.2 && s < 0.85) minClearance = Math.min(minClearance, tip[1]);
      }
      const L = leg.side > 0;
      push(L ? 'upperLegL' : 'upperLegR', t, r.thigh);
      push(L ? 'lowerLegL' : 'lowerLegR', t, r.shin);
      push(L ? 'footL' : 'footR', t, footLocal);
      push(L ? 'toesL' : 'toesR', t, [r.foot.toes, 0, 0]);
    }
    // Trunk: lean, the thorax turns against the pelvis, the roll is taken out above the waist.
    const bobPhase = Math.cos(4 * Math.PI * (t - p.high));
    const extraLean = spec.trunk.bounce * (0.5 - 0.5 * bobPhase);
    const thoraxYaw = -(1 + spec.trunk.counter) * pr[1];
    // Over the hurt leg while it stands (Z− = to the left).
    const lurch = limp ? -limp.side * limp.lurch * sparing(spec, t) : 0;
    push('spine', t, [
      lean * 0.45 + extraLean * 0.5 - pr[0] * 0.5,
      thoraxYaw * 0.45,
      -pr[2] * 0.6 + lurch * 0.55,
    ]);
    push('chest', t, [
      lean * 0.55 + extraLean * 0.5 - pr[0] * 0.5,
      thoraxYaw * 0.55,
      -pr[2] * 0.4 + lurch * 0.45,
    ]);
    // The head stays level and looks ahead.
    const worldYaw = pr[1] + thoraxYaw;
    push('neck', t, [-(lean + extraLean) * 0.45, -worldYaw * 0.4, -lurch * 0.4]);
    push('head', t, [-(lean + extraLean) * 0.45, -worldYaw * 0.6, -lurch * 0.3]);
    // Arms swing opposite to the legs (the left arm leads when the right leg does).
    const arms = spec.arms;
    for (const side of [1, -1] as const) {
      const phase = 2 * Math.PI * (t - (side > 0 ? 0.5 : 0) - arms.lag);
      const swing = arms.mean + arms.swing * course.along[1] * Math.cos(phase);
      const forward = 0.5 + 0.5 * Math.cos(phase - 0.3);
      const L = side > 0;
      push(L ? 'upperArmL' : 'upperArmR', t, [-swing, 0, side * arms.out]);
      push(L ? 'lowerArmL' : 'lowerArmR', t, [-(arms.elbow + arms.elbowSwing * forward), 0, 0]);
      push(L ? 'handL' : 'handR', t, [-4 - 4 * forward, 0, side * 3]);
      // The shoulder girdle follows the arm a little (forward with the swing, down at the back).
      push(L ? 'clavicleL' : 'clavicleR', t, [0, -side * 0.12 * (swing - arms.mean), 0]);
    }
  }
  const clip: ClipDef = {
    name: spec.name,
    duration: spec.stride / spec.speed,
    loop: true,
    tracks,
    hips: hipsKeys,
    stride: spec.stride,
    speed: spec.speed,
    direction: spec.direction ?? 0,
    crouched: spec.crouched ?? false,
    stances: [legs[0].spec.stance, legs[1].spec.stance],
    limp: limp?.side ?? 0,
    second,
  };
  return { clip, maxLowering, maxSlip, minClearance };
}
