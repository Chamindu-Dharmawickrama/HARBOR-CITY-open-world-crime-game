import type { FigureKey, FigureSpec, Reach, Turned } from '../characters/anim/figure';
import { mirrored } from './figures';

type V3 = [number, number, number];
type Turns = Partial<Record<Turned, V3>>;

/**
 * What people do with their hands, their head or their whole body while they stand, walk or sit: reactions
 * (`content/reactions.ts`) and activities (`content/activities.ts`) name these clips. Places in metres on the reference
 * body: the shoulders are at (±0.19, 1.47, 0), the ears 0.09 above the origin of the head.
 */

/** A hand somewhere in front of the body, the elbow down and out. `side`: 1 = the left one. */
const hand = (side: 1 | -1, at: V3, end: V3 = [0, 0, 0], pole: V3 = [side * 0.5, -1, -0.15]): Reach => ({
  at,
  pole,
  end,
});
/** A hand at the head, and it goes along with it. */
const atHead = (side: 1 | -1, at: V3, end: V3 = [0, 0, 0], pole: V3 = [side * 0.6, -1, 0.3]): Reach => ({
  at,
  of: 'head',
  pole,
  end,
});

const figure = (
  name: string,
  duration: number,
  keys: FigureKey[],
  more: Partial<FigureSpec> = {},
): FigureSpec => ({
  ...{ name, duration, loop: true, keys },
  ...more,
});

// ---- standing or walking: arms, head and trunk ------------------------------------------------------------------

const calling = (t: number, neck: V3, head: V3): FigureKey => ({
  t,
  turn: { chest: [0, 0, 0], neck, head, clavicleR: [0, 0, -6] },
  wristR: atHead(-1, [-0.165, -0.01, 0.145], [-42, 0, 0], [-0.6, -1, 0.2]),
});
const PHONE = figure(
  'phone',
  7,
  [
    calling(0, [3, 0, -5], [2, 0, -5]),
    calling(0.3, [7, 6, -4], [6, 8, -4]),
    calling(0.55, [2, -6, -5], [-2, -9, -5]),
    calling(0.8, [5, 2, -4], [8, 3, -5]),
  ],
  { holds: 'phone' },
);

const filming = (t: number, x: number, y: number): FigureKey => ({
  t,
  turn: {
    chest: [-2, x * 60, 0],
    neck: [-2, x * 60, 0],
    head: [-2, 0, 0],
    clavicleL: [0, -6, 4],
    clavicleR: [0, 6, -4],
  },
  wristL: hand(1, [0.13 + x, 1.45 + y, 0.33], [0, 40, 0], [0.8, -1, 0]),
  wristR: hand(-1, [-0.11 + x, 1.46 + y, 0.35], [0, -75, 0], [-0.8, -1, 0]),
});
const FILM = figure('film', 6, [filming(0, 0, 0), filming(0.35, 0.04, 0.02), filming(0.7, -0.03, -0.01)], {
  holds: 'phone',
});

const reading = (t: number, nod: number, y: number): FigureKey => ({
  t,
  turn: { chest: [5, 0, 0], neck: [16 + nod, 0, 0], head: [14 + nod, 0, 0] },
  wristL: hand(1, [0.08, 1.12 + y, 0.27], [0, 55, 0]),
  wristR: hand(-1, [-0.07, 1.14 + y, 0.29], [0, -75, 0]),
});
const READ = figure(
  'read',
  6,
  [reading(0, 0, 0), reading(0.3, 2, 0.008), reading(0.62, -2, 0), reading(0.8, 1, 0.01)],
  {
    holds: 'phone',
  },
);

const eating = (t: number, food: Reach, head: V3): FigureKey => ({
  t,
  turn: { chest: [3, 0, 0], neck: [4, 0, 0], head },
  wristR: food,
});
const MOUTH = atHead(-1, [-0.075, -0.07, 0.2], [-24, -30, 0], [-0.9, -1, 0.1]);
const PLATE = atHead(-1, [-0.1, -0.4, 0.26], [-10, -30, 0], [-0.9, -1, 0.1]);
const EAT = figure(
  'eat',
  5.5,
  [
    eating(0, PLATE, [4, 0, 0]),
    eating(0.16, MOUTH, [8, 0, 0]),
    eating(0.26, MOUTH, [2, 0, 0]),
    eating(0.42, PLATE, [0, 12, 0]),
    eating(0.7, PLATE, [3, -10, 0]),
  ],
  { holds: 'snack' },
);

const looking = (t: number, yaw: number): FigureKey => ({
  t,
  turn: {
    spine: [0, yaw * 0.12, 0],
    chest: [0, yaw * 0.2, 0],
    neck: [-2, yaw * 0.4, 0],
    head: [0, yaw * 0.5, 0],
  },
});
const LOOK_AROUND = figure('lookAround', 7, [
  looking(0, 0),
  looking(0.18, 48),
  looking(0.36, 44),
  looking(0.56, -46),
  looking(0.8, -40),
]);

/** Cranes the neck to see better. */
const PEER = figure('peer', 3, [
  { t: 0, turn: { chest: [4, 0, 0], neck: [12, 0, 4], head: [-9, 0, 2] } },
  { t: 0.5, turn: { chest: [3, 0, 0], neck: [13, 0, -4], head: [-10, 0, -2] } },
]);

const pointing = (t: number, at: V3, chest: V3): FigureKey => ({
  t,
  turn: { chest, clavicleR: [0, 16, -4] },
  wristR: hand(-1, at, [0, 85, 0], [-0.7, -1, 0]),
});
const POINT = figure('point', 2.6, [
  pointing(0, [-0.12, 1.47, 0.53], [2, 6, 0]),
  pointing(0.25, [-0.12, 1.45, 0.5], [3, 6, 0]),
  pointing(0.5, [-0.12, 1.48, 0.53], [2, 6, 0]),
  pointing(0.75, [-0.14, 1.46, 0.46], [4, 4, 0]),
]);

const arguing = (t: number, left: V3, right: V3, chest: V3): FigureKey => ({
  t,
  turn: { spine: [5, 0, 0], chest, neck: [3, 0, 0], head: [-3, 0, 0] },
  wristL: hand(1, left, [-10, 60, 0]),
  wristR: hand(-1, right, [-10, -60, 0]),
});
const ARGUE = figure('argue', 2.8, [
  arguing(0, [0.24, 1.14, 0.3], [-0.24, 1.36, 0.4], [6, 8, 0]),
  arguing(0.18, [0.26, 1.16, 0.32], [-0.26, 1.16, 0.42], [9, 6, 0]),
  arguing(0.36, [0.24, 1.18, 0.3], [-0.24, 1.36, 0.4], [6, 8, 0]),
  arguing(0.58, [0.36, 1.3, 0.34], [-0.36, 1.28, 0.34], [2, 0, 0]),
  arguing(0.8, [0.34, 1.12, 0.36], [-0.3, 1.14, 0.34], [8, -6, 0]),
]);

const waving = (t: number, x: number): FigureKey => ({
  t,
  turn: { chest: [-2, 0, 3], neck: [-3, 0, -2], clavicleR: [0, 0, -14] },
  wristR: hand(-1, [x, 1.86, 0.1], [0, -70, (x + 0.34) * 90], [-1, -0.2, 0.1]),
});
const WAVE = figure('wave', 1.2, [waving(0, -0.46), waving(0.5, -0.22)]);

const beckoning = (t: number, at: V3, end: V3): FigureKey => ({
  t,
  turn: { chest: [2, 8, 0], neck: [0, -4, 0], clavicleR: [0, 8, -6] },
  wristR: hand(-1, at, end, [-0.8, -1, 0]),
});
const BECKON = figure('beckon', 1.3, [
  beckoning(0, [-0.24, 1.42, 0.48], [10, -80, 0]),
  beckoning(0.5, [-0.18, 1.53, 0.235], [-40, -80, 0]),
]);

const HANDS_ON_HEAD = figure('handsOnHead', 5, [
  ...[0, 1].map((i): FigureKey => ({
    t: i * 0.5,
    turn: {
      chest: [2 - 4 * i, 0, 0],
      neck: [4, 0, 0],
      head: [2 + 5 * i, 4 - 8 * i, 0],
      clavicleL: [0, 0, 16],
      clavicleR: [0, 0, -16],
    },
    wristL: atHead(1, [0.135, 0.2, -0.02], [0, 0, 62], [1, 0.1, 0.15]),
    wristR: atHead(-1, [-0.135, 0.2, -0.02], [0, 0, -62], [-1, 0.1, 0.15]),
  })),
]);

/** A hand before the mouth, the other arm across the body. */
const DISMAY = figure('dismay', 5, [
  ...[0, 1].map((i): FigureKey => ({
    t: i * 0.5,
    turn: { chest: [4, 0, 0], neck: [5, 0, 0], head: [4, i ? 6 : -5, 0] },
    wristL: hand(1, [-0.02, 1.14, 0.2], [0, 0, 30], [1, -0.5, 0.2]),
    wristR: atHead(-1, [-0.055, -0.13, 0.2], [0, 0, 24], [-0.5, -1, 0.1]),
  })),
]);

/** Palms up before the chest: keep away from me. */
const WARD = figure('ward', 2.2, [
  ...[0, 1].map((i): FigureKey => ({
    t: i * 0.5,
    turn: {
      spine: [-4, 0, 0],
      chest: [-4, 0, 0],
      neck: [4, 0, 0],
      clavicleL: [0, 0, 8],
      clavicleR: [0, 0, -8],
    },
    wristL: hand(1, [0.22, 1.32 + 0.02 * i, 0.38 - 0.03 * i], [-48, 85, 0]),
    wristR: hand(-1, [-0.22, 1.33 - 0.02 * i, 0.36 + 0.03 * i], [-48, -85, 0]),
  })),
]);

/** A fright: the arms fly up before the face and tremble there. */
const STARTLE = figure('startle', 0.7, [
  ...[0, 1].map((i): FigureKey => ({
    t: i * 0.5,
    turn: {
      spine: [6, 0, 0],
      chest: [8, 0, 0],
      neck: [10, 0, 0],
      head: [2, 0, 0],
      clavicleL: [0, 0, 18],
      clavicleR: [0, 0, -18],
    },
    wristL: hand(1, [0.13, 1.46 + 0.008 * i, 0.23], [-10, 70, 10], [0.7, -1, 0.2]),
    wristR: hand(-1, [-0.12, 1.42 - 0.008 * i, 0.25], [-10, -70, -10], [-0.7, -1, 0.2]),
  })),
]);

const browsing = (t: number, yaw: number, lean: number): FigureKey => ({
  t,
  turn: {
    spine: [4 + lean * 0.4, yaw * 0.1, 0],
    chest: [3 + lean * 0.5, yaw * 0.15, 0],
    neck: [6, yaw * 0.35, 0],
    head: [4 - lean * 0.3, yaw * 0.4, 0],
  },
});
/** Before a shop window. */
const BROWSE = figure('browse', 9, [
  browsing(0, 24, 0),
  browsing(0.22, 10, 14),
  browsing(0.42, 6, 15),
  browsing(0.6, -22, 2),
  browsing(0.82, -30, 4),
]);

const glancing = (t: number, yaw: number): FigureKey => ({
  t,
  turn: { chest: [0, yaw * 0.25, 0], neck: [0, yaw * 0.35, 0], head: [2, yaw * 0.4, 0] },
});
/** Running, with a look over the shoulder now and then. */
const GLANCE_BACK = figure('glanceBack', 5.5, [
  ...[glancing(0, 0), glancing(0.12, 105), glancing(0.24, 105), glancing(0.36, 0), glancing(0.62, 0)],
  ...[glancing(0.72, -100), glancing(0.8, -100), glancing(0.9, 0)],
]);

// ---- the whole body ---------------------------------------------------------------------------------------------

const foot = (at: V3, turnOut = 0): Reach => ({
  at,
  pole: [at[0] * 1.2, 0.3, 1],
  end: [0, turnOut, 0],
  level: true,
});

/** Standing on one leg with a hand on the one that hurts (the left one). */
const HOLD_LEG = figure('holdLegL', 4, [
  ...[0, 1].map((i): FigureKey => ({
    t: i * 0.5,
    turn: {
      spine: [17 + 2 * i, 0, -5],
      chest: [15 + 2 * i, 0, -4],
      neck: [-8, 0, 0],
      head: [-6 + 8 * i, 0, 3],
    },
    wristL: hand(1, [0.18, 0.86, 0.29], [10, 0, 0], [1, 0.2, -0.6]),
  })),
]);

/** Out of breath, the hands on the knees. */
const panting = (t: number, breath: number): FigureKey => ({
  t,
  hips: [0, -0.1, -0.13],
  turn: {
    hips: [26, 0, 0],
    spine: [16 - 3 * breath, 0, 0],
    chest: [14 - 6 * breath, 0, 0],
    neck: [-14, 0, 0],
    head: [-8 - 5 * breath, 0, 0],
  },
  wristL: hand(1, [0.17, 0.68, 0.24], [10, 0, 0], [1, 0.3, -0.5]),
  wristR: hand(-1, [-0.17, 0.68, 0.24], [10, 0, 0], [-1, 0.3, -0.5]),
  ankleL: foot([0.17, 0.08, 0.02], 10),
  ankleR: foot([-0.17, 0.08, -0.02], -10),
});
const PANT = figure('pant', 1.3, [panting(0, 0), panting(0.45, 1)], { fade: 0.6 });

const sitting = (t: number, turn: Turns, left: Reach, right: Reach): FigureKey => ({
  t,
  hips: [0, 0.56 - 0.99, -0.06],
  turn: { hips: [-9, 0, 0], spine: [5, 0, 0], chest: [5, 0, 0], ...turn },
  wristL: left,
  wristR: right,
  ankleL: foot([0.13, 0.08, 0.4], 9),
  ankleR: foot([-0.12, 0.08, 0.35], -9),
});
const THIGH_L = hand(1, [0.14, 0.72, 0.26], [6, 0, 10], [1, 0.1, -0.6]);
const THIGH_R = hand(-1, [-0.14, 0.72, 0.24], [6, 0, -10], [-1, 0.1, -0.6]);
const SIT = figure(
  'sit',
  11,
  [
    sitting(0, { neck: [2, 0, 0], head: [2, 0, 0] }, THIGH_L, THIGH_R),
    sitting(0.2, { neck: [0, 16, 0], head: [0, 22, 0] }, THIGH_L, THIGH_R),
    sitting(0.42, { neck: [0, 12, 0], head: [2, 18, 0] }, THIGH_L, THIGH_R),
    sitting(0.6, { neck: [4, -12, 0], head: [6, -18, 0] }, THIGH_L, THIGH_R),
    sitting(0.82, { neck: [8, -2, 0], head: [10, 0, 0] }, THIGH_L, THIGH_R),
  ],
  { seat: 0.56, fade: 0.9 },
);
const SIT_READ = figure(
  'sitRead',
  7,
  [0, 1].map((i) =>
    sitting(
      i * 0.5,
      { spine: [9, 0, 0], chest: [10, 0, 0], neck: [14 + 2 * i, 0, 0], head: [12, 0, 0] },
      hand(1, [0.09, 0.84, 0.3], [0, 55, 0], [1, -0.3, -0.2]),
      hand(-1, [-0.06, 0.87 + 0.01 * i, 0.31], [0, -75, 0], [-1, -0.3, -0.2]),
    ),
  ),
  { seat: 0.56, fade: 0.9, holds: 'phone' },
);

/** The back against a wall, the ankles crossed, the arms folded. */
const leaning = (t: number, yaw: number): FigureKey => ({
  t,
  hips: [0, -0.045, 0.02],
  turn: {
    hips: [-7, 0, 0],
    spine: [0, 0, 0],
    chest: [1, 0, 0],
    neck: [6, yaw * 0.4, 0],
    head: [2, yaw * 0.6, 0],
  },
  wristL: hand(1, [-0.08, 1.17, 0.13], [0, 0, -45], [0.5, -0.6, 0.5]),
  wristR: hand(-1, [0.05, 1.14, 0.11], [0, 0, 45], [-0.5, -0.6, 0.5]),
  ankleL: foot([0.05, 0.08, 0.3], 12),
  ankleR: foot([-0.09, 0.08, 0.23], -10),
});
const LEAN = figure(
  'lean',
  10,
  [leaning(0, 18), leaning(0.25, 30), leaning(0.45, -10), leaning(0.7, -28), leaning(0.88, 0)],
  { fade: 0.8 },
);

/** On one knee beside somebody, the hands busy with them. */
const kneeling = (t: number, left: V3, right: V3, head: V3): FigureKey => ({
  t,
  hips: [0, 0.52 - 0.99, -0.08],
  turn: { hips: [14, 0, 0], spine: [26, 0, 0], chest: [24, 0, 0], neck: [-6, 0, 0], head },
  wristL: hand(1, left, [-20, 40, 0], [1, 0, -0.4]),
  wristR: hand(-1, right, [-20, -40, 0], [-1, 0, -0.4]),
  ankleL: foot([0.15, 0.08, 0.3], 8),
  ankleR: { at: [-0.12, 0.11, -0.44], pole: [-0.1, -1, 0.7], end: [48, 0, 0], level: true },
});
const EXAMINE = figure(
  'examine',
  5,
  [
    kneeling(0, [0.14, 0.4, 0.5], [-0.12, 0.38, 0.5], [6, 0, 0]),
    kneeling(0.25, [0.1, 0.38, 0.51], [-0.16, 0.45, 0.42], [8, 10, 0]),
    kneeling(0.5, [0.18, 0.45, 0.42], [-0.08, 0.38, 0.51], [2, -8, 0]),
    kneeling(0.75, [0.12, 0.39, 0.5], [-0.1, 0.4, 0.5], [-14, 0, 0]),
  ],
  { fade: 0.6 },
);

/** Pulls somebody up by the hand. */
const pullingUp = (t: number, lean: number, y: number, z: number): FigureKey => ({
  t,
  hips: [0, -0.02 - lean * 0.0028, -lean * 0.003],
  turn: {
    hips: [lean * 0.4, 0, 0],
    spine: [lean * 0.35, 0, 0],
    chest: [lean * 0.25, 0, 0],
    neck: [-lean * 0.3, 0, 0],
  },
  wristL: hand(1, [0.17, y + 0.05, z - 0.04], [0, 20, 0]),
  wristR: hand(-1, [-0.12, y, z], [0, -20, 0]),
  ankleL: foot([0.13, 0.08, 0.14], 10),
  ankleR: foot([-0.13, 0.08, -0.12], -14),
});
const HELP_UP = figure(
  'helpUp',
  1.7,
  [
    pullingUp(0, 58, 0.68, 0.5),
    pullingUp(0.25, 60, 0.67, 0.5),
    pullingUp(0.8, 8, 1.05, 0.38),
    pullingUp(1, 4, 1.08, 0.36),
  ],
  { loop: false, fade: 0.25 },
);

/** Down behind something or on the spot, the hands over the head. */
const ducking = (t: number, sway: number): FigureKey => ({
  t,
  hips: [0, 0.58 - 0.99, -0.12],
  turn: {
    hips: [26, 0, 0],
    spine: [18, 0, sway],
    chest: [16, 0, sway],
    neck: [14, 0, 0],
    head: [16, 0, 0],
    clavicleL: [0, 0, 16],
    clavicleR: [0, 0, -16],
  },
  wristL: atHead(1, [0.15, 0.15, 0.02], [0, 0, 60], [1, 0, 0.9]),
  wristR: atHead(-1, [-0.15, 0.17, 0.0], [0, 0, -60], [-1, 0, 0.9]),
  ankleL: foot([0.15, 0.08, 0.16], 12),
  ankleR: { at: [-0.13, 0.13, -0.17], pole: [-0.3, 0.1, 1], end: [32, -10, 0], level: true },
});
const DUCK = figure('duck', 1.6, [ducking(0, 1), ducking(0.5, -1)]);

export const GESTURES: readonly FigureSpec[] = [
  ...[
    PHONE,
    FILM,
    READ,
    EAT,
    LOOK_AROUND,
    PEER,
    POINT,
    ARGUE,
    WAVE,
    BECKON,
    HANDS_ON_HEAD,
    DISMAY,
    WARD,
    STARTLE,
  ],
  ...[
    BROWSE,
    GLANCE_BACK,
    PANT,
    HOLD_LEG,
    mirrored(HOLD_LEG, 'holdLegR'),
    SIT,
    SIT_READ,
    LEAN,
    EXAMINE,
    HELP_UP,
    DUCK,
  ],
];
