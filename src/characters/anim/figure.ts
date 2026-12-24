import { BONES, DEFAULT_BODY, restOffsets, type BoneName } from '../rig/skeleton-def';
import type { ClipDef, HandItem, Key } from './clip';
import {
  add,
  eulerDeg,
  len,
  qEuler,
  qInv,
  qMul,
  qRotate,
  smooth,
  solveLegWorld,
  sub,
  type Q,
  type V3,
} from './quat-math';

/** The bones a figure sets by angle. */
export type Turned = 'hips' | 'spine' | 'chest' | 'neck' | 'head' | 'clavicleL' | 'clavicleR';

/** Where a wrist or an ankle is. */
export interface Reach {
  /** In the axes of the figure (m, reference body; the ground is y = 0), or from the origin of the bone `of`. */
  at: V3;
  of?: 'chest' | 'head' | 'hips';
  /** The way the elbow or the knee points. */
  pole: V3;
  /** Hand or foot (deg): turned from the forearm or the shin, or `level` = in the axes of the figure. */
  end: V3;
  level?: boolean;
}

/** One moment of a figure. What no key of a figure mentions is left to the clip it is laid over. */
export interface FigureKey {
  /** 0..1. */
  t: number;
  /** Pelvis off its place in the standing body (m). */
  hips?: V3;
  turn?: Partial<Record<Turned, V3>>;
  wristL?: Reach;
  wristR?: Reach;
  ankleL?: Reach;
  ankleR?: Reach;
}

/** A clip given by where hands and feet are, not by the angles of arms and legs. */
export interface FigureSpec {
  name: string;
  duration: number;
  loop: boolean;
  /** Every key mentions the same things; between two of them the figure eases from one to the other. */
  keys: readonly FigureKey[];
  /** The keys lie close together and are followed at an even pace. */
  steady?: boolean;
  /** It covers ground at this speed (m/s). */
  speed?: number;
  /** The pelvis is at this height (m) however tall they are: on a seat. */
  seat?: number;
  /** Laid over somebody it comes and goes in this time (s). */
  fade?: number;
  /** In the right hand. */
  holds?: HandItem;
}

/** Times (0..1) at which a figure is worked out. */
const DENSITY = { perSecond: 8, least: 12, most: 48 } as const;

const LIMBS = [
  { key: 'wristL', bones: ['upperArmL', 'lowerArmL', 'handL'], hinge: -1 },
  { key: 'wristR', bones: ['upperArmR', 'lowerArmR', 'handR'], hinge: -1 },
  { key: 'ankleL', bones: ['upperLegL', 'lowerLegL', 'footL'], hinge: 1 },
  { key: 'ankleR', bones: ['upperLegR', 'lowerLegR', 'footR'], hinge: 1 },
] as const;

const PARENT: Record<Turned, Turned | null> = {
  hips: null,
  spine: 'hips',
  chest: 'spine',
  neck: 'chest',
  head: 'neck',
  clavicleL: 'chest',
  clavicleR: 'chest',
};
const TRUNK = Object.keys(PARENT) as Turned[];

/** The clip, and how far at most a hand or foot stays off its place because the limb is too short (m, for tests). */
export function synthesizeFigure(spec: FigureSpec): { clip: ClipDef; maxError: number } {
  const rest = restOffsets(DEFAULT_BODY);
  const tracks: Partial<Record<BoneName, Key[]>> = {};
  const hipsKeys: Key[] = [];
  let maxError = 0;
  const push = (bone: BoneName, t: number, e: V3): void => {
    (tracks[bone] ??= []).push([t, e[0], e[1], e[2]]);
  };
  const turned = TRUNK.filter((b) => spec.keys.some((k) => k.turn?.[b]));
  const moves = spec.keys.some((k) => k.hips);
  for (const key of moments(spec)) {
    const at = {} as Record<Turned, V3>;
    const way = {} as Record<Turned, Q>;
    for (const bone of TRUNK) {
      const e = key.turn?.[bone] ?? [0, 0, 0];
      const parent = PARENT[bone];
      const own = qEuler(...e);
      at[bone] = parent
        ? add(at[parent], qRotate(way[parent], [...rest[bone]]))
        : add([...rest.hips], key.hips ?? [0, 0, 0]);
      way[bone] = parent ? qMul(way[parent], own) : own;
      if (turned.includes(bone)) push(bone, key.t, e);
    }
    if (moves) hipsKeys.push([key.t, ...(key.hips ?? ([0, 0, 0] as V3))]);
    for (const { key: name, bones, hinge } of LIMBS) {
      const reach = key[name];
      if (!reach) continue;
      const [upper, lower, end] = bones;
      const parent: Turned = hinge > 0 ? 'hips' : upper === 'upperArmL' ? 'clavicleL' : 'clavicleR';
      const joint = add(at[parent], qRotate(way[parent], [...rest[upper]]));
      const { of } = reach;
      const target = of ? add(at[of], qRotate(way[of], reach.at)) : reach.at;
      const pole = of ? qRotate(way[of], reach.pole) : reach.pole;
      const solved = solveLegWorld(
        joint,
        target,
        -rest[lower][1],
        -rest[end][1],
        pole,
        qRotate(way[parent], [1, 0, 0]),
        hinge,
      );
      maxError = Math.max(maxError, len(sub(solved.ankle, target)));
      push(upper, key.t, eulerDeg(qMul(qInv(way[parent]), solved.thigh)));
      push(lower, key.t, eulerDeg(qMul(qInv(solved.thigh), solved.shin)));
      push(end, key.t, reach.level ? eulerDeg(qMul(qInv(solved.shin), qEuler(...reach.end))) : reach.end);
    }
  }
  for (const bone of BONES) unwind(tracks[bone]);
  const clip: ClipDef = { name: spec.name, duration: spec.duration, loop: spec.loop, tracks };
  if (moves) clip.hips = hipsKeys;
  if (spec.speed) clip.speed = spec.speed;
  if (spec.seat) clip.seat = spec.seat;
  if (spec.fade) clip.fade = spec.fade;
  if (spec.holds) clip.holds = spec.holds;
  return { clip, maxError };
}

/** The figure at even steps of time. */
function moments({ duration, loop, keys, steady }: FigureSpec): FigureKey[] {
  if (keys.length === 1) return [{ ...keys[0], t: 0 }];
  const n = Math.round(Math.min(DENSITY.most, Math.max(DENSITY.least, duration * DENSITY.perSecond)));
  return Array.from({ length: loop ? n : n + 1 }, (_, i) => {
    const t = i / n;
    let a = keys.length - 1;
    keys.forEach((k, j) => {
      if (k.t <= t) a = j;
    });
    if (keys[0].t > t) a = keys.length - 1;
    const from = keys[a];
    const to = keys[(a + 1) % keys.length];
    if (!loop && to.t <= from.t) return { ...from, t };
    const gap = (to.t - from.t + 1) % 1 || 1;
    const u = ((t - from.t + 1) % 1) / gap;
    return { ...(between(from, to, steady ? u : smooth(u)) as FigureKey), t };
  });
}

/** All numbers of `a`, that far on the way to those of `b`. */
function between(a: unknown, b: unknown, u: number): unknown {
  if (typeof a === 'number' && typeof b === 'number') return a + (b - a) * u;
  if (Array.isArray(a) && Array.isArray(b)) return a.map((v, i) => between(v, b[i], u));
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) return a;
  const other = b as Record<string, unknown>;
  return Object.fromEntries(Object.entries(a).map(([k, v]) => [k, k in other ? between(v, other[k], u) : v]));
}

/** Angles go the short way from key to key: clips blend between the numbers. */
function unwind(keys: Key[] | undefined): void {
  if (!keys) return;
  for (let i = 1; i < keys.length; i++)
    for (let c = 1; c <= 3; c++) {
      const by = Math.round((keys[i - 1][c] - keys[i][c]) / 360) * 360;
      if (by !== 0) keys[i] = keys[i].map((v, k) => (k === c ? v + by : v)) as unknown as Key;
    }
}
