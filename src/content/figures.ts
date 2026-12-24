import type { FigureKey, FigureSpec, Reach, Turned } from '../characters/anim/figure';

type V3 = [number, number, number];

/** The pelvis this far above the ground (m): the standing body has it at 0.99. */
const lying = (height: number): V3 => [0, height - 0.99, 0];

// ---- on the back, the head at −Z -----------------------------------------------------------------------------

/** One hand on the wound, one leg drawn up; the other arm lies there or waves. */
const onBack = (t: number, arm: Reach, head: number, turn: number): FigureKey => ({
  t,
  hips: lying(0.115),
  turn: {
    hips: [-90, 0, 0],
    spine: [head * 0.12, 0, 0],
    chest: [head * 0.2, 0, 0],
    neck: [4 + head * 0.4, turn * 0.4, 0],
    head: [2 + head * 0.35, turn * 0.6, 0],
  },
  wristL: { at: [0.05, 0.26, -0.14], pole: [1, -0.15, 0.1], end: [-10, 0, 20] },
  wristR: arm,
  ankleL: { at: [0.17, 0.08, 0.83], pole: [0.35, 1, 0], end: [28, 12, 0] },
  ankleR: { at: [-0.15, 0.08, 0.47], pole: [-0.12, 1, 0], end: [0, -10, 0], level: true },
});

const DOWN: Reach = { at: [-0.6, 0.06, -0.2], pole: [-1, 0.25, -1], end: [-8, 0, 0] };
const up = (x: number, y: number, z: number): Reach => ({
  at: [x, y, z],
  pole: [-1, -0.35, 0.3],
  end: [-8, 0, 0],
});

const LIE_HURT: FigureSpec = {
  name: 'lieHurt',
  duration: 8,
  loop: true,
  keys: [
    onBack(0, DOWN, 0, 14),
    onBack(0.1, up(-0.3, 0.6, -0.42), 26, -12),
    onBack(0.17, up(-0.46, 0.55, -0.36), 30, -16),
    onBack(0.24, up(-0.22, 0.6, -0.4), 30, -12),
    onBack(0.31, up(-0.46, 0.55, -0.36), 28, -16),
    onBack(0.38, up(-0.24, 0.6, -0.42), 24, -12),
    onBack(0.52, DOWN, 2, -6),
    onBack(0.8, DOWN, 0, 18),
  ],
};

// ---- on the front, the head at +Z ----------------------------------------------------------------------------

/** A stretch of the way covered in one cycle of crawling (m). */
export const CRAWL_STRIDE = 0.6;
/** Share of the cycle for which a forearm bears the weight, and how far ahead of the pelvis it is put down (m). */
const PULL = { stance: 0.62, ahead: 0.88, lift: 0.07 } as const;

const wave = (t: number): number => Math.sin(2 * Math.PI * t);

/** A wrist at cycle time t: down on the ground it goes back with the ground, then up and forward again. */
function pull(t: number, side: 1 | -1): Reach {
  const own = (((t + (side > 0 ? 0 : 0.5)) % 1) + 1) % 1;
  const way = CRAWL_STRIDE * PULL.stance;
  const back =
    own < PULL.stance
      ? own / PULL.stance
      : 0.5 + 0.5 * Math.cos((Math.PI * (own - PULL.stance)) / (1 - PULL.stance));
  const up =
    own < PULL.stance ? 0 : PULL.lift * Math.sin((Math.PI * (own - PULL.stance)) / (1 - PULL.stance));
  return {
    at: [side * (0.2 - 0.05 * back), 0.045 + up, PULL.ahead - way * back],
    pole: [side, -0.05, -0.55],
    end: [-12, 0, 0],
  };
}

const onFront = (t: number, wristL: Reach, wristR: Reach, look: V3, push: number): FigureKey => ({
  t,
  hips: lying(0.13 + 0.012 * Math.abs(wave(t))),
  turn: {
    hips: [80, 0, 5 * wave(t)],
    spine: [-9, 0, -4 * wave(t)],
    chest: [-9, 0, -5 * wave(t)],
    neck: [-26 + look[0] * 0.5, look[1] * 0.4, 0],
    head: [-22 + look[0] * 0.5, look[1] * 0.6, 0],
  },
  wristL,
  wristR,
  // The right leg pushes, the left one is dragged along.
  ankleL: { at: [0.13, 0.085, -0.85], pole: [0.8, -0.5, 0], end: [58, 0, 0] },
  ankleR: { at: [-0.14 - 0.12 * push, 0.085, -0.83 + 0.3 * push], pole: [-1, 0, 0.35], end: [52, 0, 0] },
});

const CRAWL: FigureSpec = {
  name: 'crawl',
  duration: 2.4,
  speed: CRAWL_STRIDE / 2.4,
  loop: true,
  steady: true,
  keys: Array.from({ length: 24 }, (_, i) => {
    const t = i / 24;
    return onFront(
      t,
      pull(t, 1),
      pull(t, -1),
      [0, 6 * wave(t), 0],
      0.5 + 0.5 * Math.cos(2 * Math.PI * (t - 0.05)),
    );
  }),
};

const propped = (side: 1 | -1): Reach => ({
  at: [side * 0.1, 0.045, 0.66],
  pole: [side, -0.05, -0.3],
  end: [-12, 0, 0],
});
const raised = (x: number, y: number): Reach => ({ at: [x, y, 0.8], pole: [-1, -0.4, 0], end: [-8, 0, 0] });
const flat: Reach = { at: [-0.22, 0.045, 0.72], pole: [-1, -0.05, -0.4], end: [-12, 0, 0] };

/** Propped on one elbow; the other arm goes up now and then. */
const FRONT_HURT: FigureSpec = {
  name: 'frontHurt',
  duration: 7,
  loop: true,
  keys: [
    { ...onFront(0, propped(1), flat, [34, 10, 0], 0.15), t: 0 },
    { ...onFront(0, propped(1), raised(-0.3, 0.56), [0, -8, 0], 0.15), t: 0.12 },
    { ...onFront(0, propped(1), raised(-0.44, 0.52), [0, -14, 0], 0.15), t: 0.2 },
    { ...onFront(0, propped(1), raised(-0.26, 0.57), [0, -8, 0], 0.15), t: 0.28 },
    { ...onFront(0, propped(1), raised(-0.42, 0.52), [0, -12, 0], 0.15), t: 0.36 },
    { ...onFront(0, propped(1), flat, [20, -4, 0], 0.15), t: 0.5 },
    { ...onFront(0, propped(1), flat, [40, 12, 0], 0.15), t: 0.75 },
  ],
};

// ---- the other way round -------------------------------------------------------------------------------------

const flip = ([x, y, z]: V3): V3 => [-x, y, z];
const turnOver = ([x, y, z]: V3): V3 => [x, -y, -z];
const other = (r: Reach | undefined): Reach | undefined =>
  r && { ...r, at: flip(r.at), pole: flip(r.pole), end: turnOver(r.end) };
const SWAP: Partial<Record<Turned, Turned>> = { clavicleL: 'clavicleR', clavicleR: 'clavicleL' };

/** Left and right change places. */
export function mirrored(spec: FigureSpec, name: string): FigureSpec {
  const keys = spec.keys.map((k): FigureKey => {
    const turn: NonNullable<FigureKey['turn']> = {};
    for (const [bone, e] of Object.entries(k.turn ?? {}))
      turn[SWAP[bone as Turned] ?? (bone as Turned)] = turnOver(e);
    const out: FigureKey = { t: k.t, turn };
    if (k.hips) out.hips = flip(k.hips);
    for (const [to, from] of [
      ['wristL', 'wristR'],
      ['wristR', 'wristL'],
      ['ankleL', 'ankleR'],
      ['ankleR', 'ankleL'],
    ] as const) {
      const reach = other(k[from]);
      if (reach) out[to] = reach;
    }
    return out;
  });
  return { ...spec, name, keys };
}

/** People who cannot get up: on the back, on the front, and dragging themselves along. L, R: the leg that is hurt. */
export const LYING_FIGURES: readonly FigureSpec[] = [LIE_HURT, FRONT_HURT, CRAWL].flatMap((s) => [
  { ...s, name: `${s.name}L` },
  mirrored(s, `${s.name}R`),
]);
