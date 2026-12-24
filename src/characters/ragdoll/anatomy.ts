import type { BoneName } from '../rig/skeleton-def';

type Three = readonly [x: number, y: number, z: number];

/** A ball joint of the body. Angles in degrees; about X limbs swing back (+) and forward (−), the trunk leans forward (+). */
export interface BallJointSpec {
  /** Middle of its range, seen from the bone above: turns about X, then Y, then Z. */
  readonly middle: Three;
  /** How far it goes each way from there, about its own axes. For limbs Y is the twist. */
  readonly reach: Three;
  /** What its muscles manage (N·m). */
  readonly strength: number;
  /** Where a conscious person wants it in a fall, and once they lie there, as turns from the middle. */
  readonly guard: Three;
  readonly rest: Three;
}

/** A hinge about X, and the angles a conscious person bends it to in a fall and lying. */
export interface HingeSpec {
  readonly limits: readonly [min: number, max: number];
  readonly strength: number;
  readonly guard: number;
  readonly rest: number;
}

const arm = (side: 1 | -1): BallJointSpec => ({
  middle: [-45, 0, 40 * side],
  reach: [85, 75, 75],
  strength: 45,
  guard: [-5, 0, -15 * side],
  rest: [40, 0, -20 * side],
});

const leg = (side: 1 | -1): BallJointSpec => ({
  middle: [-45, 0, 10 * side],
  reach: [70, 35, 32],
  strength: 110,
  guard: [5, 0, 0],
  rest: [35, 0, 0],
});

const ELBOW: HingeSpec = { limits: [-143, 3], strength: 30, guard: -80, rest: -30 };
const KNEE: HingeSpec = { limits: [-3, 143], strength: 80, guard: 60, rest: 20 };

/** What the joints of a ragdoll can do. */
export const BALL_JOINTS = {
  spine: { middle: [15, 0, 0], reach: [35, 30, 28], strength: 150, guard: [5, 0, 0], rest: [-10, 0, 0] },
  neck: { middle: [3, 0, 0], reach: [42, 60, 35], strength: 25, guard: [18, 0, 0], rest: [0, 0, 0] },
  upperArmL: arm(1),
  upperArmR: arm(-1),
  upperLegL: leg(1),
  upperLegR: leg(-1),
} as const satisfies Partial<Record<BoneName, BallJointSpec>>;

export const HINGES = {
  lowerArmL: ELBOW,
  lowerArmR: ELBOW,
  lowerLegL: KNEE,
  lowerLegR: KNEE,
} as const satisfies Partial<Record<BoneName, HingeSpec>>;
