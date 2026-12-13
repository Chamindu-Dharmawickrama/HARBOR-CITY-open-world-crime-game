import { Rng } from '../core/rng';
import { centroid, insetPolygon, pointInPolygon } from '../world/gen/geometry2d';
import type { CityLayout, DistrictId } from '../world/gen/types';

/** One Stash: a crate tucked away behind the buildings. */
export interface StashSpot {
  readonly index: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly district: DistrictId;
}

/** What finding stashes unlocks: weapons waiting at every safehouse from `count` stashes on. */
export interface StashReward {
  readonly count: number;
  readonly weapon: string;
  readonly ammo: number;
}

export const STASHES = {
  count: 50,
  /** Each stash pays this much. */
  cash: 100,
  /** Stashes keep this far apart (m); relaxed if the city is too small. */
  spacing: 110,
  /** Hidden: at least this far from any sidewalk node (m). */
  hidden: 9,
  /** Kept inside the lot edge (m). */
  inset: 2,
  /** Pickup radius (m). */
  radius: 1.6,
} as const;

interface StashCity {
  readonly layout: CityLayout;
  readonly terrain: {
    districtAt(x: number, z: number): DistrictId | null;
    heightAt(x: number, z: number): number;
    isLand(x: number, z: number): boolean;
  };
}

/**
 * Places the stashes for a seed: corners and middles of lots (backyards, yards, gaps between
 * buildings) away from the sidewalks and outside buildings, spread across the city.
 */
export function placeStashes(city: StashCity, seed: number, count: number = STASHES.count): StashSpot[] {
  const { layout, terrain } = city;
  // Sidewalk grid for the "hidden" test.
  const cell = 10;
  const walks = new Map<string, { x: number; z: number }[]>();
  for (const n of layout.sidewalks) {
    const k = `${Math.floor(n.x / cell)},${Math.floor(n.z / cell)}`;
    const list = walks.get(k);
    if (list) list.push(n);
    else walks.set(k, [n]);
  }
  const nearWalk = (x: number, z: number): boolean => {
    const cx = Math.floor(x / cell);
    const cz = Math.floor(z / cell);
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (const n of walks.get(`${cx + i},${cz + j}`) ?? [])
          if ((n.x - x) ** 2 + (n.z - z) ** 2 < STASHES.hidden ** 2) return true;
    return false;
  };
  const byLot = new Map<number, (typeof layout.buildings)[number][]>();
  for (const b of layout.buildings) {
    const list = byLot.get(b.lot);
    if (list) list.push(b);
    else byLot.set(b.lot, [b]);
  }
  const candidates: { x: number; z: number; district: DistrictId }[] = [];
  for (const lot of layout.lots) {
    const inner = insetPolygon(lot.polygon, STASHES.inset);
    if (!inner || inner.length < 3) continue;
    // Corners of the inset lot (nudged toward its middle) and the middle itself.
    const c = centroid(inner);
    for (const p of [...inner, c]) {
      const x = p.x + (c.x - p.x) * 0.08;
      const z = p.z + (c.z - p.z) * 0.08;
      if (!terrain.isLand(x, z) || nearWalk(x, z)) continue;
      const district = terrain.districtAt(x, z);
      if (district === null) continue;
      if ((byLot.get(lot.id) ?? []).some((b) => b.tiers[0] && pointInPolygon({ x, z }, b.tiers[0].footprint)))
        continue;
      candidates.push({ x, z, district });
    }
  }
  // Seeded shuffle, then keep far-apart ones.
  const rng = new Rng(`${seed}:stashes`);
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = rng.int(0, i + 1);
    const t = candidates[i];
    candidates[i] = candidates[j];
    candidates[j] = t;
  }
  const chosen: { x: number; z: number; district: DistrictId }[] = [];
  let spacing: number = STASHES.spacing;
  while (chosen.length < count && spacing > 10) {
    for (const c of candidates) {
      if (chosen.length >= count) break;
      if (chosen.some((s) => (s.x - c.x) ** 2 + (s.z - c.z) ** 2 < spacing * spacing)) continue;
      chosen.push(c);
    }
    spacing *= 0.8;
  }
  return chosen.map((c, index) => ({
    index,
    x: c.x,
    y: terrain.heightAt(c.x, c.z),
    z: c.z,
    district: c.district,
  }));
}

// ---- found bits (saved as 32-bit words) ---------------------------------------------------------------

export function stashFound(words: readonly number[], index: number): boolean {
  return ((words[index >> 5] ?? 0) & (1 << (index & 31))) !== 0;
}

/** The words with one more stash marked found (a new array). */
export function withStash(words: readonly number[], index: number): number[] {
  const out = [...words];
  while (out.length <= index >> 5) out.push(0);
  out[index >> 5] = (out[index >> 5] | (1 << (index & 31))) >>> 0;
  return out;
}

export function stashCount(words: readonly number[], total: number): number {
  let n = 0;
  for (let i = 0; i < total; i++) if (stashFound(words, i)) n++;
  return n;
}

/** Rewards unlocked by `found` stashes. */
export function stashUnlocks(rewards: readonly StashReward[], found: number): StashReward[] {
  return rewards.filter((r) => found >= r.count);
}

/** The reward that finding the `found`-th stash unlocks right now (or null). */
export function stashMilestone(rewards: readonly StashReward[], found: number): StashReward | null {
  return rewards.find((r) => r.count === found) ?? null;
}
