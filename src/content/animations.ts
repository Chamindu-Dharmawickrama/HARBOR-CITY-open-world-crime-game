import type { ClipDef, Key } from '../characters/anim/clip';
import type { ProceduralMotion } from '../characters/anim/clip-library';
import type { GaitSpec } from '../characters/anim/gait';
import type { ArmPoseSpec, StanceSpec } from '../characters/anim/stance';

/**
 * Hand-authored animation clips (degrees; see characters/rig/skeleton-def.ts for axis
 * conventions). Cyclic locomotion clips share one phase convention: the LEFT foot contacts the
 * ground at t = 0 and the right foot at t = 0.5, so they can be blended in step.
 */

/** Same keys shifted by `offset` in normalised time (wrapped and re-sorted) — the other leg/arm. */
function shift(keys: readonly Key[], offset: number): Key[] {
  return keys
    .map(([t, x, y, z]) => [(((t + offset) % 1) + 1) % 1, x, y, z] as const)
    .sort((a, b) => a[0] - b[0])
    .filter((k, i, all) => i === 0 || k[0] !== all[i - 1][0]);
}

/** Mirrors Y/Z (twist and side swing) for the right side of the body. */
function mirror(keys: readonly Key[]): Key[] {
  return keys.map(([t, x, y, z]) => [t, x, -y, -z] as const);
}

function cycle(
  name: string,
  duration: number,
  leg: { upper: Key[]; lower: Key[]; foot: Key[] },
  arm: { upper: Key[]; lower: Key[] },
  extra: ClipDef['tracks'],
  hips: Key[],
): ClipDef {
  return {
    name,
    duration,
    loop: true,
    tracks: {
      upperLegL: leg.upper,
      lowerLegL: leg.lower,
      footL: leg.foot,
      upperLegR: shift(leg.upper, 0.5),
      lowerLegR: shift(leg.lower, 0.5),
      footR: shift(leg.foot, 0.5),
      upperArmL: arm.upper,
      lowerArmL: arm.lower,
      upperArmR: mirror(shift(arm.upper, 0.5)),
      lowerArmR: mirror(shift(arm.lower, 0.5)),
      ...extra,
    },
    hips,
  };
}

const CROUCH_HIPS = -0.36;

const crouchIdle: ClipDef = {
  name: 'crouchIdle',
  duration: 2.4,
  loop: true,
  tracks: {
    spine: [
      [0, 24, 0, 0],
      [0.5, 26, 0, 0],
    ],
    chest: [[0, 10, 0, 0]],
    neck: [[0, -18, 0, 0]],
    head: [
      [0, -12, 0, 0],
      [0.5, -12, 6, 0],
    ],
    upperArmL: [[0, -20, 0, 10]],
    lowerArmL: [[0, -50, 0, 0]],
    upperArmR: [[0, -20, 0, -10]],
    lowerArmR: [[0, -50, 0, 0]],
    upperLegL: [[0, -74, 0, 6]],
    lowerLegL: [[0, 100, 0, 0]],
    footL: [[0, -26, 0, 0]],
    upperLegR: [[0, -70, 0, -6]],
    lowerLegR: [[0, 98, 0, 0]],
    footR: [[0, -28, 0, 0]],
  },
  hips: [
    [0, 0, CROUCH_HIPS, 0],
    [0.5, 0, CROUCH_HIPS - 0.01, 0],
  ],
};

const crouchWalk = cycle(
  'crouchWalk',
  1.15,
  {
    upper: [
      [0, -88, 0, 4],
      [0.25, -70, 0, 4],
      [0.5, -52, 0, 4],
      [0.75, -80, 0, 4],
    ],
    lower: [
      [0, 100, 0, 0],
      [0.25, 96, 0, 0],
      [0.5, 92, 0, 0],
      [0.7, 118, 0, 0],
    ],
    foot: [
      [0, -18, 0, 0],
      [0.5, -34, 0, 0],
    ],
  },
  {
    upper: [
      [0, -6, 0, 10],
      [0.5, -32, 0, 10],
    ],
    lower: [
      [0, -48, 0, 0],
      [0.5, -60, 0, 0],
    ],
  },
  {
    spine: [
      [0, 26, 3, 0],
      [0.5, 26, -3, 0],
    ],
    chest: [[0, 10, 0, 0]],
    neck: [[0, -20, 0, 0]],
    head: [[0, -12, 0, 0]],
  },
  [
    [0, 0, CROUCH_HIPS - 0.02, 0],
    [0.25, 0, CROUCH_HIPS + 0.01, 0],
    [0.5, 0, CROUCH_HIPS - 0.02, 0],
    [0.75, 0, CROUCH_HIPS + 0.01, 0],
  ],
);

const jump: ClipDef = {
  name: 'jump',
  duration: 1,
  loop: true,
  tracks: {
    spine: [[0, -4, 0, 0]],
    upperArmL: [[0, -40, 0, 38]],
    lowerArmL: [[0, -40, 0, 0]],
    upperArmR: [[0, -30, 0, -38]],
    lowerArmR: [[0, -40, 0, 0]],
    upperLegL: [[0, -48, 0, 4]],
    lowerLegL: [[0, 72, 0, 0]],
    footL: [[0, 12, 0, 0]],
    upperLegR: [[0, -12, 0, -4]],
    lowerLegR: [[0, 30, 0, 0]],
    footR: [[0, 18, 0, 0]],
  },
};

const fall: ClipDef = {
  name: 'fall',
  duration: 0.9,
  loop: true,
  tracks: {
    spine: [
      [0, -6, 0, 0],
      [0.5, -2, 0, 0],
    ],
    neck: [[0, 10, 0, 0]],
    upperArmL: [
      [0, -50, 0, 70],
      [0.5, -10, 0, 50],
    ],
    lowerArmL: [
      [0, -30, 0, 0],
      [0.5, -55, 0, 0],
    ],
    upperArmR: [
      [0, -10, 0, -50],
      [0.5, -50, 0, -70],
    ],
    lowerArmR: [
      [0, -55, 0, 0],
      [0.5, -30, 0, 0],
    ],
    upperLegL: [
      [0, -30, 0, 6],
      [0.5, -8, 0, 6],
    ],
    lowerLegL: [
      [0, 40, 0, 0],
      [0.5, 22, 0, 0],
    ],
    upperLegR: [
      [0, -8, 0, -6],
      [0.5, -30, 0, -6],
    ],
    lowerLegR: [
      [0, 22, 0, 0],
      [0.5, 40, 0, 0],
    ],
  },
};

const land: ClipDef = {
  name: 'land',
  duration: 0.42,
  loop: false,
  tracks: {
    spine: [
      [0, 6, 0, 0],
      [0.3, 22, 0, 0],
      [1, 2, 0, 0],
    ],
    upperArmL: [
      [0, -20, 0, 20],
      [0.3, -30, 0, 25],
      [1, 2, 0, 6],
    ],
    upperArmR: [
      [0, -20, 0, -20],
      [0.3, -30, 0, -25],
      [1, 2, 0, -6],
    ],
    lowerArmL: [
      [0, -30, 0, 0],
      [1, -8, 0, 0],
    ],
    lowerArmR: [
      [0, -30, 0, 0],
      [1, -8, 0, 0],
    ],
    upperLegL: [
      [0, -30, 0, 0],
      [0.3, -62, 0, 4],
      [1, -2, 0, 2],
    ],
    lowerLegL: [
      [0, 50, 0, 0],
      [0.3, 92, 0, 0],
      [1, 3, 0, 0],
    ],
    footL: [
      [0, -18, 0, 0],
      [0.3, -30, 0, 0],
      [1, 0, 0, 0],
    ],
    upperLegR: [
      [0, -26, 0, 0],
      [0.3, -58, 0, -4],
      [1, 2, 0, -2],
    ],
    lowerLegR: [
      [0, 46, 0, 0],
      [0.3, 88, 0, 0],
      [1, 3, 0, 0],
    ],
    footR: [
      [0, -18, 0, 0],
      [0.3, -30, 0, 0],
      [1, 0, 0, 0],
    ],
  },
  hips: [
    [0, 0, -0.1, 0],
    [0.3, 0, -0.3, 0],
    [1, 0, 0, 0],
  ],
};

const climb: ClipDef = {
  name: 'climb',
  duration: 1,
  loop: false,
  tracks: {
    spine: [
      [0, 10, 0, 0],
      [0.4, 18, 0, 0],
      [0.7, 42, 0, 0],
      [1, 3, 0, 0],
    ],
    neck: [
      [0, -20, 0, 0],
      [0.7, -24, 0, 0],
      [1, -2, 0, 0],
    ],
    upperArmL: [
      [0, -165, 0, 12],
      [0.35, -150, 0, 12],
      [0.65, -40, 0, 22],
      [1, 2, 0, 6],
    ],
    lowerArmL: [
      [0, -10, 0, 0],
      [0.35, -40, 0, 0],
      [0.65, -20, 0, 0],
      [1, -8, 0, 0],
    ],
    upperArmR: [
      [0, -165, 0, -12],
      [0.35, -150, 0, -12],
      [0.65, -40, 0, -22],
      [1, 2, 0, -6],
    ],
    lowerArmR: [
      [0, -10, 0, 0],
      [0.35, -40, 0, 0],
      [0.65, -20, 0, 0],
      [1, -8, 0, 0],
    ],
    upperLegL: [
      [0, -20, 0, 0],
      [0.4, -50, 0, 0],
      [0.7, -95, 0, 6],
      [1, -2, 0, 2],
    ],
    lowerLegL: [
      [0, 30, 0, 0],
      [0.4, 70, 0, 0],
      [0.7, 110, 0, 0],
      [1, 3, 0, 0],
    ],
    upperLegR: [
      [0, 0, 0, 0],
      [0.4, -20, 0, 0],
      [0.7, -40, 0, -4],
      [1, 2, 0, -2],
    ],
    lowerLegR: [
      [0, 10, 0, 0],
      [0.4, 45, 0, 0],
      [0.7, 60, 0, 0],
      [1, 3, 0, 0],
    ],
  },
};

const swimIdle: ClipDef = {
  name: 'swimIdle',
  duration: 1.8,
  loop: true,
  tracks: {
    spine: [[0, 12, 0, 0]],
    neck: [[0, -10, 0, 0]],
    upperArmL: [
      [0, -40, -20, 50],
      [0.5, -40, 25, 40],
    ],
    lowerArmL: [
      [0, -30, 0, 0],
      [0.5, -50, 0, 0],
    ],
    upperArmR: [
      [0, -40, 25, -40],
      [0.5, -40, -20, -50],
    ],
    lowerArmR: [
      [0, -50, 0, 0],
      [0.5, -30, 0, 0],
    ],
    upperLegL: [
      [0, -30, 0, 6],
      [0.5, 10, 0, 6],
    ],
    lowerLegL: [
      [0, 30, 0, 0],
      [0.5, 60, 0, 0],
    ],
    upperLegR: [
      [0, 10, 0, -6],
      [0.5, -30, 0, -6],
    ],
    lowerLegR: [
      [0, 60, 0, 0],
      [0.5, 30, 0, 0],
    ],
  },
  hips: [
    [0, 0, 0, 0],
    [0.5, 0, 0.03, 0],
  ],
};

const swim: ClipDef = {
  name: 'swim',
  duration: 1.3,
  loop: true,
  tracks: {
    hips: [[0, 78, 0, 0]],
    spine: [
      [0, 0, 6, 0],
      [0.5, 0, -6, 0],
    ],
    neck: [[0, -45, 0, 0]],
    head: [[0, -25, 0, 0]],
    upperArmL: [
      [0, -170, 0, 10],
      [0.25, -100, 0, 10],
      [0.5, 10, 0, 15],
      [0.75, -60, 0, 50],
    ],
    lowerArmL: [
      [0, -10, 0, 0],
      [0.25, -30, 0, 0],
      [0.5, -10, 0, 0],
      [0.75, -80, 0, 0],
    ],
    upperArmR: [
      [0, 10, 0, -15],
      [0.25, -60, 0, -50],
      [0.5, -170, 0, -10],
      [0.75, -100, 0, -10],
    ],
    lowerArmR: [
      [0, -10, 0, 0],
      [0.25, -80, 0, 0],
      [0.5, -10, 0, 0],
      [0.75, -30, 0, 0],
    ],
    upperLegL: [
      [0, -12, 0, 4],
      [0.25, 12, 0, 4],
      [0.5, -12, 0, 4],
      [0.75, 12, 0, 4],
    ],
    lowerLegL: [
      [0, 20, 0, 0],
      [0.25, 8, 0, 0],
      [0.5, 20, 0, 0],
      [0.75, 8, 0, 0],
    ],
    upperLegR: [
      [0, 12, 0, -4],
      [0.25, -12, 0, -4],
      [0.5, 12, 0, -4],
      [0.75, -12, 0, -4],
    ],
    lowerLegR: [
      [0, 8, 0, 0],
      [0.25, 20, 0, 0],
      [0.5, 8, 0, 0],
      [0.75, 20, 0, 0],
    ],
    footL: [[0, 40, 0, 0]],
    footR: [[0, 40, 0, 0]],
  },
  hips: [[0, 0, 0.55, -0.4]],
};

/** Unarmed guard stance (upper body only; weapons add their own aims in M5). Fists at chin height. */
const aim: ClipDef = {
  name: 'aim',
  duration: 1,
  loop: true,
  tracks: {
    spine: [[0, 6, 0, 0]],
    chest: [[0, 3, 14, 0]],
    head: [[0, -6, -12, 0]],
    upperArmL: [[0, -28, -8, 12]],
    lowerArmL: [[0, -118, 0, 0]],
    upperArmR: [[0, -20, 8, -14]],
    lowerArmR: [[0, -124, 0, 0]],
  },
};

const punch: ClipDef = {
  name: 'punch',
  duration: 0.45,
  loop: false,
  tracks: {
    chest: [
      [0, 2, 12, 0],
      [0.35, 4, -22, 0],
      [1, 2, 12, 0],
    ],
    upperArmL: [
      [0, -55, 0, 16],
      [0.35, -40, 0, 20],
      [1, -55, 0, 16],
    ],
    lowerArmL: [
      [0, -110, 0, 0],
      [1, -110, 0, 0],
    ],
    upperArmR: [
      [0, -45, 0, -18],
      [0.35, -88, 0, -4],
      [1, -45, 0, -18],
    ],
    lowerArmR: [
      [0, -115, 0, 0],
      [0.35, -6, 0, 0],
      [1, -115, 0, 0],
    ],
  },
};

/** Additive flinch when hit (applied on top of whatever is playing). */
const hit: ClipDef = {
  name: 'hit',
  duration: 0.35,
  loop: false,
  tracks: {
    spine: [
      [0, 0, 0, 0],
      [0.3, -10, 4, 0],
      [1, 0, 0, 0],
    ],
    chest: [
      [0, 0, 0, 0],
      [0.3, -8, 0, 0],
      [1, 0, 0, 0],
    ],
    head: [
      [0, 0, 0, 0],
      [0.25, -16, 6, 0],
      [1, 0, 0, 0],
    ],
  },
};

const die: ClipDef = {
  name: 'die',
  duration: 1.2,
  loop: false,
  tracks: {
    hips: [
      [0, 0, 0, 0],
      [0.35, -30, 10, 0],
      [0.75, -86, 18, 0],
      [1, -90, 20, 0],
    ],
    spine: [
      [0, 0, 0, 0],
      [0.5, -10, 0, 0],
      [1, -4, 0, 0],
    ],
    neck: [
      [0, 0, 0, 0],
      [0.8, 10, 0, 0],
      [1, 6, 30, 0],
    ],
    upperArmL: [
      [0, -20, 0, 30],
      [0.5, -60, 0, 70],
      [1, -30, 0, 80],
    ],
    lowerArmL: [
      [0, -30, 0, 0],
      [1, -20, 0, 0],
    ],
    upperArmR: [
      [0, -20, 0, -30],
      [0.5, -40, 0, -60],
      [1, -10, 0, -70],
    ],
    lowerArmR: [
      [0, -30, 0, 0],
      [1, -40, 0, 0],
    ],
    upperLegL: [
      [0, -10, 0, 0],
      [0.5, -50, 0, 6],
      [1, -30, 0, 10],
    ],
    lowerLegL: [
      [0, 20, 0, 0],
      [0.5, 60, 0, 0],
      [1, 30, 0, 0],
    ],
    upperLegR: [
      [0, 0, 0, 0],
      [0.5, -30, 0, -6],
      [1, -6, 0, -12],
    ],
    lowerLegR: [
      [0, 10, 0, 0],
      [0.5, 40, 0, 0],
      [1, 6, 0, 0],
    ],
  },
  hips: [
    [0, 0, 0, 0],
    [0.35, 0, -0.25, -0.05],
    [0.75, 0, -0.72, -0.35],
    [1, 0, -0.8, -0.4],
  ],
};

// ---- weapons (upper body) --------------------------------------------------------------------
// Weapon meshes are placed at the right hand and pointed along the aim direction in code; the left
// hand is pulled onto the grip by IK, so these poses set the arms roughly and the head forward.

/** Two-handed pistol stance: both arms forward at shoulder height, hands meeting in the middle. */
const aimPistol: ClipDef = {
  name: 'aimPistol',
  duration: 1,
  loop: true,
  tracks: {
    spine: [[0, 4, 0, 0]],
    chest: [[0, 2, -6, 0]],
    neck: [[0, -2, 3, 0]],
    head: [[0, -4, 3, 0]],
    upperArmR: [[0, -84, 4, 18]],
    lowerArmR: [[0, -6, 0, 0]],
    upperArmL: [[0, -72, -6, -26]],
    lowerArmL: [[0, -28, 0, 0]],
  },
};

/** Shouldered long gun: body bladed (left shoulder forward), right elbow out, left arm on the fore-end. */
const aimRifle: ClipDef = {
  name: 'aimRifle',
  duration: 1,
  loop: true,
  tracks: {
    spine: [[0, 5, -6, 0]],
    chest: [[0, 3, -12, 0]],
    neck: [[0, -3, 8, 0]],
    head: [[0, -6, 10, 6]],
    upperArmR: [[0, -50, 10, -38]],
    lowerArmR: [[0, -92, 0, 0]],
    upperArmL: [[0, -66, -8, -12]],
    lowerArmL: [[0, -38, 0, 0]],
  },
};

/** Bat raised over the right shoulder, both hands on the handle. */
const aimMelee: ClipDef = {
  name: 'aimMelee',
  duration: 1,
  loop: true,
  tracks: {
    spine: [[0, 6, 0, 0]],
    chest: [[0, 3, 12, 0]],
    head: [[0, -6, -12, 0]],
    upperArmR: [[0, -34, 0, -44]],
    lowerArmR: [[0, -112, 0, 0]],
    upperArmL: [[0, -42, 0, -30]],
    lowerArmL: [[0, -108, 0, 0]],
  },
};

/** Throw ready: right arm cocked back over the shoulder, left arm pointing at the target. */
const aimThrow: ClipDef = {
  name: 'aimThrow',
  duration: 1,
  loop: true,
  tracks: {
    spine: [[0, 2, -8, 0]],
    chest: [[0, -4, -16, 0]],
    head: [[0, -4, 14, 0]],
    upperArmR: [[0, 18, 0, -82]],
    lowerArmR: [[0, -105, 0, 0]],
    upperArmL: [[0, -62, 0, 8]],
    lowerArmL: [[0, -20, 0, 0]],
  },
};

/** Pistol in the right hand, held low at the side. */
const carryPistol: ClipDef = {
  name: 'carryPistol',
  duration: 1,
  loop: true,
  tracks: {
    upperArmR: [[0, -14, 0, -6]],
    lowerArmR: [[0, -42, 0, 0]],
  },
};

/** Low ready: long gun across the body, muzzle forward and down. */
const carryRifle: ClipDef = {
  name: 'carryRifle',
  duration: 1,
  loop: true,
  tracks: {
    upperArmR: [[0, -12, 0, -14]],
    lowerArmR: [[0, -58, 0, 0]],
    upperArmL: [[0, -34, 0, -26]],
    lowerArmL: [[0, -74, 0, 0]],
  },
};

/** Bat hanging from the right hand. */
const carryMelee: ClipDef = {
  name: 'carryMelee',
  duration: 1,
  loop: true,
  tracks: {
    upperArmR: [[0, -6, 0, -8]],
    lowerArmR: [[0, -26, 0, 0]],
  },
};

/** Left jab from the guard. */
const jab: ClipDef = {
  name: 'jab',
  duration: 0.34,
  loop: false,
  tracks: {
    chest: [
      [0, 3, 14, 0],
      [0.35, 4, 26, 0],
      [1, 3, 14, 0],
    ],
    upperArmL: [
      [0, -28, -8, 12],
      [0.35, -84, 0, -8],
      [1, -28, -8, 12],
    ],
    lowerArmL: [
      [0, -118, 0, 0],
      [0.35, -6, 0, 0],
      [1, -118, 0, 0],
    ],
    upperArmR: [[0, -20, 8, -14]],
    lowerArmR: [[0, -124, 0, 0]],
  },
};

/** Talking: both palms opened to the listener, a small nod with it. */
const talkOpen: ClipDef = {
  name: 'talkOpen',
  duration: 1.9,
  loop: false,
  tracks: {
    chest: [
      [0, 0, 0, 0],
      [0.25, 2, 3, 0],
      [0.7, 2, -2, 0],
      [1, 0, 0, 0],
    ],
    head: [
      [0, 0, 0, 0],
      [0.3, 5, 0, 2],
      [0.5, -2, 0, 0],
      [0.75, 4, 0, -2],
      [1, 0, 0, 0],
    ],
    upperArmL: [
      [0, 2, 0, 7],
      [0.25, -26, 0, 16],
      [0.7, -22, 0, 18],
      [1, 2, 0, 7],
    ],
    lowerArmL: [
      [0, -12, 0, 0],
      [0.25, -72, 0, 0],
      [0.5, -62, 0, 0],
      [0.7, -74, 0, 0],
      [1, -12, 0, 0],
    ],
    upperArmR: [
      [0, 2, 0, -7],
      [0.28, -28, 0, -16],
      [0.7, -24, 0, -18],
      [1, 2, 0, -7],
    ],
    lowerArmR: [
      [0, -12, 0, 0],
      [0.28, -76, 0, 0],
      [0.52, -64, 0, 0],
      [0.72, -78, 0, 0],
      [1, -12, 0, 0],
    ],
  },
};

/** Heaving a car back onto its wheels: both hands low under the edge, then up and over, and away. */
const heave: ClipDef = {
  name: 'heave',
  duration: 1.4,
  loop: false,
  tracks: {
    spine: [
      [0, 0, 0, 0],
      [0.18, 26, 0, 0],
      [0.45, 18, 0, 0],
      [0.75, 14, 0, 0],
      [1, 0, 0, 0],
    ],
    chest: [
      [0, 0, 0, 0],
      [0.18, 16, 0, 0],
      [0.45, 8, 0, 0],
      [0.75, 10, 0, 0],
      [1, 0, 0, 0],
    ],
    head: [
      [0, 0, 0, 0],
      [0.18, -18, 0, 0],
      [0.75, -14, 0, 0],
      [1, 0, 0, 0],
    ],
    upperArmL: [
      [0, 2, 0, 7],
      [0.18, -38, 0, 8],
      [0.45, -78, 0, 8],
      [0.75, -104, 0, 8],
      [1, 2, 0, 7],
    ],
    lowerArmL: [
      [0, -14, 0, 0],
      [0.18, -34, 0, 0],
      [0.45, -58, 0, 0],
      [0.75, -8, 0, 0],
      [1, -14, 0, 0],
    ],
    upperArmR: [
      [0, 2, 0, -7],
      [0.18, -38, 0, -8],
      [0.45, -78, 0, -8],
      [0.75, -104, 0, -8],
      [1, 2, 0, -7],
    ],
    lowerArmR: [
      [0, -14, 0, 0],
      [0.18, -34, 0, 0],
      [0.45, -58, 0, 0],
      [0.75, -8, 0, 0],
      [1, -14, 0, 0],
    ],
  },
};

/** Talking: the right hand makes the point, tapping the air twice. */
const talkPoint: ClipDef = {
  name: 'talkPoint',
  duration: 1.7,
  loop: false,
  tracks: {
    chest: [
      [0, 0, 0, 0],
      [0.3, 3, 8, 0],
      [0.75, 3, 6, 0],
      [1, 0, 0, 0],
    ],
    head: [
      [0, 0, 0, 0],
      [0.3, 3, -6, 0],
      [0.55, 6, -5, 0],
      [1, 0, 0, 0],
    ],
    upperArmL: [[0, 2, 0, 7]],
    lowerArmL: [[0, -14, 0, 0]],
    upperArmR: [
      [0, 2, 0, -7],
      [0.28, -44, 0, -8],
      [0.42, -38, 0, -8],
      [0.56, -46, 0, -8],
      [0.72, -40, 0, -8],
      [1, 2, 0, -7],
    ],
    lowerArmR: [
      [0, -12, 0, 0],
      [0.28, -66, 0, 0],
      [0.42, -82, 0, 0],
      [0.56, -60, 0, 0],
      [0.72, -78, 0, 0],
      [1, -12, 0, 0],
    ],
  },
};

/** Talking: a shrug, shoulders up and palms out. */
const talkShrug: ClipDef = {
  name: 'talkShrug',
  duration: 1.6,
  loop: false,
  tracks: {
    chest: [
      [0, 0, 0, 0],
      [0.35, -2, 0, 0],
      [1, 0, 0, 0],
    ],
    head: [
      [0, 0, 0, 0],
      [0.35, 2, 0, 9],
      [0.65, 2, 0, 8],
      [1, 0, 0, 0],
    ],
    clavicleL: [
      [0, 0, 0, 0],
      [0.35, 0, 0, 13],
      [0.6, 0, 0, 12],
      [1, 0, 0, 0],
    ],
    clavicleR: [
      [0, 0, 0, 0],
      [0.35, 0, 0, -13],
      [0.6, 0, 0, -12],
      [1, 0, 0, 0],
    ],
    upperArmL: [
      [0, 2, 0, 7],
      [0.35, -10, 0, 24],
      [0.6, -10, 0, 23],
      [1, 2, 0, 7],
    ],
    lowerArmL: [
      [0, -12, 0, 0],
      [0.35, -82, 0, 0],
      [0.6, -80, 0, 0],
      [1, -12, 0, 0],
    ],
    upperArmR: [
      [0, 2, 0, -7],
      [0.35, -10, 0, -24],
      [0.6, -10, 0, -23],
      [1, 2, 0, -7],
    ],
    lowerArmR: [
      [0, -12, 0, 0],
      [0.35, -82, 0, 0],
      [0.6, -80, 0, 0],
      [1, -12, 0, 0],
    ],
  },
};

/** Talking: a small beat of the left hand. */
const talkBeat: ClipDef = {
  name: 'talkBeat',
  duration: 1.4,
  loop: false,
  tracks: {
    chest: [
      [0, 0, 0, 0],
      [0.35, 2, -4, 0],
      [1, 0, 0, 0],
    ],
    head: [
      [0, 0, 0, 0],
      [0.3, 6, 3, 0],
      [0.6, 0, 3, -2],
      [1, 0, 0, 0],
    ],
    upperArmL: [
      [0, 2, 0, 7],
      [0.32, -30, 0, 10],
      [0.5, -24, 0, 10],
      [0.66, -30, 0, 10],
      [1, 2, 0, 7],
    ],
    lowerArmL: [
      [0, -12, 0, 0],
      [0.32, -84, 0, 0],
      [0.5, -66, 0, 0],
      [0.66, -82, 0, 0],
      [1, -12, 0, 0],
    ],
    upperArmR: [[0, 2, 0, -7]],
    lowerArmR: [[0, -14, 0, 0]],
  },
};

/** Right hook: wind up, swing the arm round with the shoulders. */
const hook: ClipDef = {
  name: 'hook',
  duration: 0.66,
  loop: false,
  tracks: {
    spine: [
      [0, 4, 8, 0],
      [0.3, 6, 16, 0],
      [0.5, 8, -24, 0],
      [1, 4, 8, 0],
    ],
    chest: [
      [0, 3, 14, 0],
      [0.3, 3, 26, 0],
      [0.5, 4, -34, 0],
      [1, 3, 14, 0],
    ],
    upperArmR: [
      [0, -20, 8, -14],
      [0.3, -40, 0, -70],
      [0.5, -78, 0, -62],
      [1, -20, 8, -14],
    ],
    lowerArmR: [
      [0, -124, 0, 0],
      [0.3, -96, 0, 0],
      [0.5, -78, 0, 0],
      [1, -124, 0, 0],
    ],
    upperArmL: [[0, -28, -8, 12]],
    lowerArmL: [[0, -118, 0, 0]],
  },
};

/** Horizontal bat swing from the right shoulder through to the left. */
const batSwing: ClipDef = {
  name: 'batSwing',
  duration: 0.68,
  loop: false,
  tracks: {
    spine: [
      [0, 4, 10, 0],
      [0.35, 6, 22, 0],
      [0.55, 8, -30, 0],
      [1, 4, 10, 0],
    ],
    chest: [
      [0, 3, 12, 0],
      [0.35, 3, 30, 0],
      [0.55, 5, -40, 0],
      [1, 3, 12, 0],
    ],
    upperArmR: [
      [0, -34, 0, -44],
      [0.35, -40, 0, -78],
      [0.55, -84, 0, 6],
      [1, -34, 0, -44],
    ],
    lowerArmR: [
      [0, -112, 0, 0],
      [0.35, -90, 0, 0],
      [0.55, -16, 0, 0],
      [1, -112, 0, 0],
    ],
    upperArmL: [
      [0, -42, 0, -30],
      [0.35, -46, 0, -58],
      [0.55, -80, 0, 18],
      [1, -42, 0, -30],
    ],
    lowerArmL: [
      [0, -108, 0, 0],
      [0.35, -94, 0, 0],
      [0.55, -20, 0, 0],
      [1, -108, 0, 0],
    ],
  },
};

/** Overhead bat chop (combo finisher). */
const batOverhead: ClipDef = {
  name: 'batOverhead',
  duration: 0.9,
  loop: false,
  tracks: {
    spine: [
      [0, 4, 0, 0],
      [0.35, -10, 0, 0],
      [0.5, 22, 0, 0],
      [1, 4, 0, 0],
    ],
    chest: [
      [0, 3, 8, 0],
      [0.35, -8, 0, 0],
      [0.5, 16, 0, 0],
      [1, 3, 8, 0],
    ],
    upperArmR: [
      [0, -34, 0, -44],
      [0.35, -168, 0, -12],
      [0.5, -70, 0, -8],
      [1, -34, 0, -44],
    ],
    lowerArmR: [
      [0, -112, 0, 0],
      [0.35, -40, 0, 0],
      [0.5, -12, 0, 0],
      [1, -112, 0, 0],
    ],
    upperArmL: [
      [0, -42, 0, -30],
      [0.35, -164, 0, 12],
      [0.5, -72, 0, 8],
      [1, -42, 0, -30],
    ],
    lowerArmL: [
      [0, -108, 0, 0],
      [0.35, -44, 0, 0],
      [0.5, -14, 0, 0],
      [1, -108, 0, 0],
    ],
  },
};

/** Overhand throw from the cocked position (release at ≈ 0.6). */
const throwClip: ClipDef = {
  name: 'throw',
  duration: 0.5,
  loop: false,
  tracks: {
    spine: [
      [0, 2, -8, 0],
      [0.55, 10, 12, 0],
      [1, 6, 4, 0],
    ],
    chest: [
      [0, -4, -18, 0],
      [0.55, 8, 22, 0],
      [1, 4, 6, 0],
    ],
    upperArmR: [
      [0, 20, 0, -84],
      [0.35, 10, 0, -100],
      [0.6, -120, 0, -20],
      [1, -60, 0, -10],
    ],
    lowerArmR: [
      [0, -108, 0, 0],
      [0.35, -120, 0, 0],
      [0.6, -20, 0, 0],
      [1, -30, 0, 0],
    ],
    upperArmL: [
      [0, -62, 0, 8],
      [0.6, -10, 0, 12],
      [1, -10, 0, 8],
    ],
    lowerArmL: [
      [0, -20, 0, 0],
      [1, -30, 0, 0],
    ],
  },
};

/** Pistol reload: gun up at the chest, left hand to the belt and back to the grip. */
const reloadPistol: ClipDef = {
  name: 'reloadPistol',
  duration: 1,
  loop: false,
  tracks: {
    chest: [[0, 4, 0, 0]],
    head: [[0, 14, 0, 0]],
    upperArmR: [[0, -36, 0, 6]],
    lowerArmR: [[0, -96, 0, 0]],
    upperArmL: [
      [0, -40, 0, -24],
      [0.3, 12, 0, 6],
      [0.45, 10, 0, 6],
      [0.75, -42, 0, -28],
      [1, -40, 0, -24],
    ],
    lowerArmL: [
      [0, -96, 0, 0],
      [0.3, -34, 0, 0],
      [0.45, -38, 0, 0],
      [0.75, -100, 0, 0],
      [1, -96, 0, 0],
    ],
  },
};

/** Long-gun reload: magazine out, a fresh one from the belt, slap it in. */
const reloadRifle: ClipDef = {
  name: 'reloadRifle',
  duration: 1,
  loop: false,
  tracks: {
    chest: [[0, 4, -6, 0]],
    head: [[0, 16, -6, 0]],
    upperArmR: [[0, -16, 0, -14]],
    lowerArmR: [[0, -62, 0, 0]],
    upperArmL: [
      [0, -34, 0, -26],
      [0.25, -26, 0, -34],
      [0.45, 6, 0, 4],
      [0.75, -26, 0, -34],
      [1, -34, 0, -26],
    ],
    lowerArmL: [
      [0, -74, 0, 0],
      [0.25, -104, 0, 0],
      [0.45, -40, 0, 0],
      [0.75, -104, 0, 0],
      [1, -74, 0, 0],
    ],
  },
};

/** Pump / bolt cycle: the support hand pulls back and pushes forward. */
const pump: ClipDef = {
  name: 'pump',
  duration: 0.42,
  loop: false,
  tracks: {
    upperArmL: [
      [0, -66, -8, -12],
      [0.45, -48, -8, -16],
      [1, -66, -8, -12],
    ],
    lowerArmL: [
      [0, -38, 0, 0],
      [0.45, -78, 0, 0],
      [1, -38, 0, 0],
    ],
  },
};

/** Additive gun kick: chest and arms jolt back, recover. */
const recoil: ClipDef = {
  name: 'recoil',
  duration: 0.16,
  loop: false,
  tracks: {
    chest: [
      [0, 0, 0, 0],
      [0.2, -4, 0, 0],
      [1, 0, 0, 0],
    ],
    head: [
      [0, 0, 0, 0],
      [0.2, -2, 0, 0],
      [1, 0, 0, 0],
    ],
    upperArmR: [
      [0, 0, 0, 0],
      [0.2, -7, 0, 0],
      [1, 0, 0, 0],
    ],
    lowerArmR: [
      [0, 0, 0, 0],
      [0.2, -10, 0, 0],
      [1, 0, 0, 0],
    ],
    upperArmL: [
      [0, 0, 0, 0],
      [0.2, -5, 0, 0],
      [1, 0, 0, 0],
    ],
  },
};

/** Surrender: both hands raised beside the head. */
const handsUp: ClipDef = {
  name: 'handsUp',
  duration: 2,
  loop: true,
  tracks: {
    spine: [[0, -2, 0, 0]],
    chest: [
      [0, -2, 0, 0],
      [0.5, -1, 0, 0],
    ],
    head: [
      [0, 10, -4, 0],
      [0.5, 12, 4, 0],
    ],
    upperArmL: [
      [0, -18, 0, 152],
      [0.5, -20, 0, 148],
    ],
    lowerArmL: [[0, -72, 0, 0]],
    upperArmR: [
      [0, -18, 0, -152],
      [0.5, -20, 0, -148],
    ],
    lowerArmR: [[0, -72, 0, 0]],
  },
};

/** Seated at a steering wheel (hips at seat height; root is the seat). */
const sitDrive: ClipDef = {
  name: 'sitDrive',
  duration: 3,
  loop: true,
  tracks: {
    spine: [[0, -8, 0, 0]],
    chest: [
      [0, 2, 0, 0],
      [0.5, 3, 0, 0],
    ],
    neck: [[0, 4, 0, 0]],
    head: [
      [0, 2, -3, 0],
      [0.5, 2, 3, 0],
    ],
    upperArmL: [[0, -52, 0, 14]],
    lowerArmL: [[0, -42, 0, 0]],
    upperArmR: [[0, -52, 0, -14]],
    lowerArmR: [[0, -42, 0, 0]],
    upperLegL: [[0, -82, 0, 6]],
    lowerLegL: [[0, 72, 0, 0]],
    footL: [[0, -8, 0, 0]],
    upperLegR: [[0, -82, 0, -6]],
    lowerLegR: [[0, 72, 0, 0]],
    footR: [[0, -8, 0, 0]],
  },
  // Root on the cabin floor; hips drop onto the seat cushion ≈ 0.3 m above it.
  hips: [[0, 0, -0.67, -0.12]],
};

/** Riding along as a passenger: seated like a driver, hands resting on the thighs. */
const sitPassenger: ClipDef = {
  name: 'sitPassenger',
  duration: 4,
  loop: true,
  tracks: {
    spine: [[0, -10, 0, 0]],
    chest: [
      [0, 2, 0, 0],
      [0.5, 3, 0, 0],
    ],
    neck: [[0, 4, 0, 0]],
    head: [
      [0, 0, -8, 0],
      [0.5, 0, 6, 0],
    ],
    upperArmL: [[0, -18, 0, 10]],
    lowerArmL: [[0, -48, 0, 0]],
    upperArmR: [[0, -18, 0, -10]],
    lowerArmR: [[0, -48, 0, 0]],
    upperLegL: [[0, -82, 0, 6]],
    lowerLegL: [[0, 72, 0, 0]],
    footL: [[0, -8, 0, 0]],
    upperLegR: [[0, -82, 0, -6]],
    lowerLegR: [[0, 72, 0, 0]],
    footR: [[0, -8, 0, 0]],
  },
  hips: [[0, 0, -0.67, -0.12]],
};

/** Astride a motorbike, leaning onto the bars. */
const sitRide: ClipDef = {
  name: 'sitRide',
  duration: 3,
  loop: true,
  tracks: {
    spine: [[0, 26, 0, 0]],
    chest: [[0, 10, 0, 0]],
    neck: [[0, -22, 0, 0]],
    head: [[0, -10, 0, 0]],
    upperArmL: [[0, -58, 0, 16]],
    lowerArmL: [[0, -30, 0, 0]],
    upperArmR: [[0, -58, 0, -16]],
    lowerArmR: [[0, -30, 0, 0]],
    upperLegL: [[0, -58, 0, 18]],
    lowerLegL: [[0, 88, 0, 0]],
    footL: [[0, -10, 0, 0]],
    upperLegR: [[0, -58, 0, -18]],
    lowerLegR: [[0, 88, 0, 0]],
    footR: [[0, -10, 0, 0]],
  },
  hips: [[0, 0, -0.42, -0.08]],
};

export const ANIMATION_CLIPS: readonly ClipDef[] = [
  sitDrive,
  sitRide,
  sitPassenger,
  crouchIdle,
  crouchWalk,
  jump,
  fall,
  land,
  climb,
  swimIdle,
  swim,
  aim,
  punch,
  hit,
  die,
  aimMelee,
  aimPistol,
  aimRifle,
  aimThrow,
  carryMelee,
  carryPistol,
  carryRifle,
  jab,
  hook,
  batSwing,
  batOverhead,
  throwClip,
  reloadPistol,
  reloadRifle,
  pump,
  recoil,
  handsUp,
  heave,
  talkOpen,
  talkPoint,
  talkShrug,
  talkBeat,
];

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
 * Standing stances (characters/anim/stance.ts): weight even or on one leg (contrapposto), with a
 * slow postural sway. People shift between them while they wait; the loops differ in length so
 * a crowd never sways in step.
 */
const STANCE_FEET = { width: 0.2, toeOut: 8, freeForward: 0.05, freeOut: 0.03, freeToeOut: 7 };
const STANCE_PELVIS = { shift: 0.045, roll: 5, yaw: 5, tilt: 2, drop: -0.003 };
const STANCE_ARMS = { out: 6, forward: 0, elbow: 9 };

export const STANCES: readonly StanceSpec[] = [
  {
    name: 'idle',
    duration: 7,
    weight: 0,
    feet: STANCE_FEET,
    pelvis: STANCE_PELVIS,
    sway: [0.009, 0.006],
    trunk: { lean: 0.5, counter: 0.5 },
    arms: STANCE_ARMS,
  },
  {
    name: 'idleWeightL',
    duration: 7.7,
    weight: 1,
    feet: STANCE_FEET,
    pelvis: STANCE_PELVIS,
    sway: [0.008, 0.004],
    trunk: { lean: 0.5, counter: 0.5 },
    arms: STANCE_ARMS,
  },
  {
    name: 'idleWeightR',
    duration: 6.6,
    weight: -1,
    feet: STANCE_FEET,
    pelvis: STANCE_PELVIS,
    sway: [0.008, 0.004],
    trunk: { lean: 0.5, counter: 0.5 },
    arms: STANCE_ARMS,
  },
];

/** Idle arm habits (overlays on the stances), solved from wrist targets on the reference body. */
export const ARM_POSES: readonly ArmPoseSpec[] = [
  {
    name: 'idleArmsPockets',
    // Wrists at the pocket openings, the hands bent down into them (hidden in the hips).
    left: { wrist: [0.158, 0.95, 0.058], pole: [0.7, 0, -1], hand: [55, 0, 0] },
    right: { wrist: [-0.158, 0.95, 0.058], pole: [-0.7, 0, -1], hand: [55, 0, 0] },
    clavicle: [0, 0, 0],
  },
  {
    name: 'idleArmsBehind',
    left: { wrist: [0.035, 1.0, -0.17], pole: [1, 0, -0.4], hand: [0, 0, 0] },
    right: { wrist: [-0.045, 1.015, -0.155], pole: [-1, 0, -0.4], hand: [0, 0, 0] },
    clavicle: [0, 5, 0],
  },
  {
    name: 'idleArmsFolded',
    // The left forearm over the right, each hand wrapping back around the other upper arm.
    left: { wrist: [-0.06, 1.2, 0.17], pole: [0.4, -0.6, 0.5], hand: [0, 0, -45] },
    right: { wrist: [0.06, 1.175, 0.15], pole: [-0.4, -0.6, 0.5], hand: [0, 0, 45] },
    clavicle: [0, -5, 0],
  },
];

/** Everything synthesised at load (gaits, stances, idle arm habits). */
export const PROCEDURAL_MOTION: ProceduralMotion = { gaits: GAITS, stances: STANCES, armPoses: ARM_POSES };
