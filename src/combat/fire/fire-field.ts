import type { Rng } from '../../core/rng';

/** One burning patch on the ground. */
export interface FirePatch {
  x: number;
  y: number;
  z: number;
  radius: number;
  age: number;
  life: number;
  /** Children this patch may still spread to, and seconds until the next attempt. */
  spreads: number;
  nextSpread: number;
  /** Generation (0 = where the bottle broke). */
  generation: number;
}

export const FIRE = {
  maxPatches: 40,
  /** Patches a broken bottle grows to (the root spreads, its children spread once more). */
  rootSpreads: 5,
  childSpreads: 1,
  radius: 1.1,
  life: [7, 9.5] as const,
  /** Seconds between spread attempts and how far a new patch lands from its parent (m). */
  spreadEvery: 0.28,
  spreadDistance: [1.1, 1.8] as const,
  /** Fade in and out (seconds): burning strength ramps over these. */
  fadeIn: 0.25,
  fadeOut: 1.5,
} as const;

/**
 * Height of walkable ground near (x, z) below `fromY`, or null where fire cannot spread (water,
 * walls, a drop).
 */
export type FireGroundProbe = (x: number, z: number, fromY: number) => number | null;

/**
 * Spreading ground fire (molotovs): a broken bottle starts a patch that spreads outwards in a few
 * steps over the first second, onto walkable ground only, each patch burning for several seconds
 * and fading out. Pure apart from the injected ground probe; deterministic for a given RNG.
 */
export class FireField {
  readonly patches: FirePatch[] = [];
  ignitions = 0;

  /** A new fire at (x, y, z) (y = ground height). */
  ignite(x: number, y: number, z: number, rng: Rng): void {
    this.ignitions++;
    this.add(x, y, z, 0, FIRE.rootSpreads, rng);
  }

  step(dt: number, rng: Rng, probe: FireGroundProbe): void {
    const list = this.patches;
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i];
      p.age += dt;
      if (p.age >= p.life) {
        list.splice(i, 1);
        continue;
      }
      if (p.spreads <= 0) continue;
      p.nextSpread -= dt;
      if (p.nextSpread > 0) continue;
      p.nextSpread = FIRE.spreadEvery;
      p.spreads--;
      if (list.length >= FIRE.maxPatches) continue;
      const angle = rng.range(0, Math.PI * 2);
      const d = rng.range(FIRE.spreadDistance[0], FIRE.spreadDistance[1]);
      const x = p.x + Math.sin(angle) * d;
      const z = p.z + Math.cos(angle) * d;
      const y = probe(x, z, p.y + 0.8);
      if (y === null || Math.abs(y - p.y) > 0.6) continue;
      // Not right on top of another patch.
      if (this.crowded(x, y, z)) continue;
      this.add(x, y, z, p.generation + 1, p.generation === 0 ? FIRE.childSpreads : 0, rng);
    }
  }

  /** Burning strength 0..1 at a point (feet within a patch, scaled by its fade). */
  strengthAt(x: number, y: number, z: number, extra = 0): number {
    let best = 0;
    for (const p of this.patches) {
      if (Math.abs(y - p.y) > 1.2) continue;
      const r = p.radius + extra;
      const d2 = (x - p.x) ** 2 + (z - p.z) ** 2;
      if (d2 > r * r) continue;
      const s = patchStrength(p);
      if (s > best) best = s;
    }
    return best;
  }

  clear(): void {
    this.patches.length = 0;
  }

  private crowded(x: number, y: number, z: number): boolean {
    for (const p of this.patches) {
      if (Math.abs(y - p.y) > 1.2) continue;
      if ((x - p.x) ** 2 + (z - p.z) ** 2 < (p.radius * 0.8) ** 2) return true;
    }
    return false;
  }

  private add(x: number, y: number, z: number, generation: number, spreads: number, rng: Rng): void {
    if (this.patches.length >= FIRE.maxPatches) return;
    this.patches.push({
      x,
      y,
      z,
      radius: FIRE.radius * (generation === 0 ? 1.15 : 1),
      age: 0,
      life: rng.range(FIRE.life[0], FIRE.life[1]) - generation * 0.6,
      spreads,
      nextSpread: FIRE.spreadEvery * (0.5 + rng.next()),
      generation,
    });
  }
}

/** Fade-in/out strength of a patch (0..1). */
export function patchStrength(p: FirePatch): number {
  const fadeIn = Math.min(1, p.age / FIRE.fadeIn);
  const fadeOut = Math.min(1, (p.life - p.age) / FIRE.fadeOut);
  return Math.max(0, Math.min(fadeIn, fadeOut));
}
