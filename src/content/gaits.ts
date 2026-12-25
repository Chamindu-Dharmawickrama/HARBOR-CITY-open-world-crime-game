import type { GaitSpec } from '../characters/anim/gait';

/**
 * Locomotion cycles, synthesised from foot trajectories (characters/anim/gait.ts) for the
 * reference 1.8 m body. Strides and stance fractions follow measured human gait: walking ≈ 118
 * steps/min at 1.4 m/s with the foot down 60 % of the cycle, running with a flight phase.
 */
export const GAITS: readonly GaitSpec[] = [
  {
    name: 'walkSlow',
    speed: 0.9,
    stride: 1.12,
    stance: 0.64,
    pelvis: { drop: -0.008, bob: 0.012, high: 0.32, tilt: 2, yaw: 2.5, roll: 3, shift: 0.026 },
    foot: {
      contact: 12,
      flat: 0.16,
      heelRise: 0.52,
      toeOff: 48,
      reach: 0.25,
      lift: 0.07,
      liftAt: 0.32,
      width: 0.11,
      toeOut: 7,
    },
    trunk: { lean: 1, counter: 0.4, bounce: 0.4 },
    arms: { swing: 8, mean: -3, elbow: 12, elbowSwing: 8, out: 6, lag: 0.05 },
  },
  {
    name: 'walk',
    speed: 1.4,
    stride: 1.44,
    stance: 0.61,
    pelvis: { drop: -0.01, bob: 0.02, high: 0.3, tilt: 3, yaw: 4, roll: 4, shift: 0.022 },
    foot: {
      contact: 18,
      flat: 0.17,
      heelRise: 0.5,
      toeOff: 58,
      reach: 0.3,
      lift: 0.09,
      liftAt: 0.3,
      width: 0.11,
      toeOut: 6,
    },
    trunk: { lean: 2, counter: 0.5, bounce: 0.6 },
    arms: { swing: 16, mean: -3, elbow: 14, elbowSwing: 14, out: 7, lag: 0.04 },
  },
  {
    name: 'walkFast',
    speed: 2.0,
    stride: 1.72,
    stance: 0.58,
    pelvis: { drop: -0.014, bob: 0.024, high: 0.29, tilt: 4, yaw: 6, roll: 4.5, shift: 0.016 },
    foot: {
      contact: 22,
      flat: 0.17,
      heelRise: 0.48,
      toeOff: 62,
      reach: 0.34,
      lift: 0.11,
      liftAt: 0.3,
      width: 0.1,
      toeOut: 5,
    },
    trunk: { lean: 4, counter: 0.6, bounce: 0.8 },
    arms: { swing: 26, mean: -2, elbow: 24, elbowSwing: 22, out: 8, lag: 0.04 },
  },
  {
    name: 'jog',
    speed: 3.0,
    stride: 2.1,
    stance: 0.38,
    pelvis: { drop: -0.03, bob: 0.03, high: 0.44, tilt: 6, yaw: 5, roll: 4, shift: 0.01 },
    foot: {
      contact: 8,
      flat: 0.22,
      heelRise: 0.45,
      toeOff: 46,
      reach: 0.3,
      lift: 0.22,
      liftAt: 0.32,
      width: 0.07,
      toeOut: 4,
    },
    trunk: { lean: 6, counter: 0.6, bounce: 2 },
    arms: { swing: 26, mean: 4, elbow: 78, elbowSwing: 14, out: 10, lag: 0.03 },
  },
  {
    name: 'run',
    speed: 4.6,
    stride: 3.0,
    stance: 0.3,
    pelvis: { drop: -0.035, bob: 0.035, high: 0.42, tilt: 8, yaw: 6, roll: 4, shift: 0.008 },
    foot: {
      contact: 4,
      flat: 0.25,
      heelRise: 0.4,
      toeOff: 55,
      reach: 0.32,
      lift: 0.34,
      liftAt: 0.3,
      width: 0.06,
      toeOut: 3,
    },
    trunk: { lean: 8, counter: 0.7, bounce: 2.5 },
    arms: { swing: 36, mean: 6, elbow: 86, elbowSwing: 16, out: 10, lag: 0.03 },
  },
  {
    name: 'sprint',
    speed: 7.2,
    stride: 4.0,
    stance: 0.22,
    pelvis: { drop: -0.04, bob: 0.035, high: 0.39, tilt: 11, yaw: 7, roll: 3, shift: 0.006 },
    foot: {
      contact: -10,
      flat: 0.25,
      heelRise: 0.35,
      toeOff: 60,
      reach: 0.34,
      lift: 0.45,
      liftAt: 0.28,
      width: 0.05,
      toeOut: 2,
    },
    trunk: { lean: 14, counter: 0.7, bounce: 3 },
    arms: { swing: 50, mean: 8, elbow: 92, elbowSwing: 14, out: 9, lag: 0.02 },
  },
];

/**
 * Moving any way but straight ahead, for people who keep their eyes and hands on something: aiming, taking cover, backing
 * off. Seven more directions at four paces; the pelvis turns part of the way as well (`hipTurn` in the animator).
 */
interface Way {
  name: string;
  direction: number;
  /** Stride compared with going straight ahead. */
  stride: number;
  /** How the foot lands and leaves, compared with going straight ahead; backward it lands on the ball. */
  contact: number;
  toeOff: number;
}

const WAYS: readonly Way[] = [
  { name: 'AheadLeft', direction: 45, stride: 0.9, contact: 0.7, toeOff: 0.85 },
  { name: 'Left', direction: 90, stride: 0.72, contact: 0.2, toeOff: 0.45 },
  { name: 'BackLeft', direction: 135, stride: 0.7, contact: -0.6, toeOff: 0.15 },
  { name: 'Back', direction: 180, stride: 0.8, contact: -0.8, toeOff: -0.12 },
  { name: 'BackRight', direction: -135, stride: 0.7, contact: -0.6, toeOff: 0.15 },
  { name: 'Right', direction: -90, stride: 0.72, contact: 0.2, toeOff: 0.45 },
  { name: 'AheadRight', direction: -45, stride: 0.9, contact: 0.7, toeOff: 0.85 },
];

/** Between the ankle and the ball: what a foot that lands on the ball is behind one that lands on the heel. */
const BALL_AHEAD = 0.128;

function sideways(base: GaitSpec, way: Way): GaitSpec {
  const stride = base.stride * way.stride;
  const a = (way.direction * Math.PI) / 180;
  const across = Math.abs(Math.sin(a));
  const ahead = Math.cos(a);
  const contact = base.foot.contact * way.contact;
  // The foot stands as long before it is under the hips as after it; pushing off with the ball reaches farther back.
  const middle = (stride * base.stance) / 2 - 0.13 * Math.max(0, ahead);
  return {
    ...base,
    name: base.name + way.name,
    stride,
    direction: way.direction,
    pelvis: {
      ...base.pelvis,
      drop: base.pelvis.drop - 0.012 * across,
      bob: base.pelvis.bob * 0.8,
      // Upright going sideways, hardly leaning going backward.
      tilt: base.pelvis.tilt * Math.max(0, ahead),
    },
    foot: {
      ...base.foot,
      contact,
      flat: Math.max(base.foot.flat, 0.2),
      heelRise: ahead < -0.9 ? 0.72 : 0.6,
      toeOff: base.foot.toeOff * way.toeOff,
      reach: middle - (contact < 0 ? BALL_AHEAD * Math.max(0, -ahead) : 0),
      lift: base.foot.lift * (ahead < 0 ? 0.7 : 0.75),
      liftAt: 0.42,
      // The feet pass each other, one in front of the other.
      width: base.foot.width + 0.11 * across,
      level: true,
    },
    trunk: { ...base.trunk, lean: base.trunk.lean * (0.4 + 0.6 * Math.max(0, ahead)) },
  };
}

const paced = (name: string): GaitSpec => {
  const gait = GAITS.find((g) => g.name === name);
  if (!gait) throw new Error(`No gait ${name}`);
  return gait;
};

export const SIDEWAYS_GAITS: readonly GaitSpec[] = ['walkSlow', 'walk', 'jog', 'run'].flatMap((name) =>
  WAYS.map((way) => sideways(paced(name), way)),
);

/** Height of the pelvis in a crouch, compared with standing (m). */
export const CROUCH_HIPS = -0.36;

const CROUCH_WALK: GaitSpec = {
  name: 'crouchWalk',
  crouched: true,
  speed: 1.8,
  stride: 1.36,
  stance: 0.6,
  pelvis: { drop: CROUCH_HIPS + 0.02, bob: 0.015, high: 0.3, tilt: 6, yaw: 7, roll: 3, shift: 0.03 },
  foot: {
    contact: 8,
    flat: 0.18,
    heelRise: 0.5,
    toeOff: 40,
    reach: 0.36,
    lift: 0.1,
    liftAt: 0.35,
    width: 0.17,
    toeOut: 9,
    level: true,
  },
  trunk: { lean: 32, counter: 0.4, bounce: 0.6 },
  arms: { swing: 13, mean: 18, elbow: 48, elbowSwing: 10, out: 10, lag: 0.04 },
};

export const CROUCHED_GAITS: readonly GaitSpec[] = [
  CROUCH_WALK,
  ...WAYS.map((way) => {
    const gait = sideways(CROUCH_WALK, way);
    return { ...gait, trunk: CROUCH_WALK.trunk, pelvis: { ...gait.pelvis, tilt: CROUCH_WALK.pelvis.tilt } };
  }),
];

interface Limping {
  name: string;
  speed: number;
  stride: number;
  /** Good foot: share of the cycle on the ground, how far ahead it lands (m), pitch at toe-off (deg). */
  stance: number;
  reach: number;
  toeOff: number;
  /** Hurt foot: the same, and from its contact to that of the good one. */
  short: number;
  hurtReach: number;
  gap: number;
  lift: number;
  lean: number;
  lurch: number;
}

const LIMPS: readonly Limping[] = [
  {
    ...{ name: 'limpSlow', speed: 0.7, stride: 0.84, stance: 0.74, reach: 0.2, toeOff: 44 },
    ...{ short: 0.46, hurtReach: 0.24, gap: 0.4, lift: 0.05, lean: 4, lurch: 9 },
  },
  {
    ...{ name: 'limp', speed: 1.4, stride: 1.2, stance: 0.66, reach: 0.24, toeOff: 52 },
    ...{ short: 0.4, hurtReach: 0.26, gap: 0.39, lift: 0.07, lean: 6, lurch: 11 },
  },
  {
    ...{ name: 'hobble', speed: 2.8, stride: 1.75, stance: 0.42, reach: 0.27, toeOff: 48 },
    ...{ short: 0.25, hurtReach: 0.24, gap: 0.4, lift: 0.12, lean: 11, lurch: 10 },
  },
];

const limping = (l: Limping, side: 1 | -1): GaitSpec => ({
  name: `${l.name}${side > 0 ? 'L' : 'R'}`,
  speed: l.speed,
  stride: l.stride,
  stance: l.stance,
  pelvis: { drop: -0.02, bob: 0.012, high: 0.3, tilt: 4, yaw: 2, roll: 3, shift: 0.02 },
  foot: {
    contact: 10,
    flat: 0.2,
    heelRise: 0.55,
    toeOff: l.toeOff,
    reach: l.reach,
    lift: l.lift + 0.02,
    liftAt: 0.35,
    width: 0.13,
    toeOut: 9,
  },
  trunk: { lean: l.lean, counter: 0.3, bounce: 1 },
  // The arms swing little: they are busy keeping the balance.
  arms: { swing: 6, mean: 4, elbow: 34, elbowSwing: 10, out: 13, lag: 0.05 },
  limp: {
    side,
    stance: l.short,
    gap: l.gap,
    reach: l.hurtReach,
    contact: 3,
    toeOff: 14,
    lurch: l.lurch,
    dip: 0.02,
  },
});

/** Sparing the left or the right leg, from a slow walk to a hobbling run. */
export const LIMPING_GAITS: readonly GaitSpec[] = LIMPS.flatMap((l) => [limping(l, 1), limping(l, -1)]);
