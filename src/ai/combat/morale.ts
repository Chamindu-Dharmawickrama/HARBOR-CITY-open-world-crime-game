import { clamp01 } from '../../core/math';

export const MORALE = {
  /** Below this a fighter falls back; below `surrender` it gives up (or flees). */
  retreat: 0.35,
  surrender: 0.16,
  /** Loss per fraction of max health taken in one hit. */
  perDamage: 0.75,
  /** A squad mate killed nearby (within 30 m) / farther away. */
  allyKilled: 0.24,
  allyKilledFar: 0.1,
  allySurrendered: 0.12,
  nearMiss: 0.012,
  /** Small boost for landing a hit. */
  hitTarget: 0.025,
  /** Recovery per second when not under fire (up to a cap set by health and base morale). */
  recovery: 0.018,
  /** Drift per second while alone and under fire. */
  aloneDrain: 0.03,
} as const;

/** A fighter's will to keep fighting (0..1). */
export class Morale {
  value: number;

  constructor(readonly base: number) {
    this.value = base;
  }

  get breaking(): boolean {
    return this.value < MORALE.retreat;
  }

  get broken(): boolean {
    return this.value < MORALE.surrender;
  }

  /** Took `fraction` of max health in one hit. */
  damaged(fraction: number): void {
    this.add(-MORALE.perDamage * fraction);
  }

  allyKilled(distance: number): void {
    this.add(-(distance < 30 ? MORALE.allyKilled : MORALE.allyKilledFar));
  }

  allySurrendered(): void {
    this.add(-MORALE.allySurrendered);
  }

  nearMiss(): void {
    this.add(-MORALE.nearMiss);
  }

  hitTarget(): void {
    this.add(MORALE.hitTarget);
  }

  /**
   * Time passing: recovers toward a cap (base × health share) when not under fire; drains while
   * alone under fire.
   */
  step(dt: number, health: number, underFire: boolean, alone: boolean): void {
    const cap = this.base * (0.45 + 0.55 * clamp01(health));
    if (underFire && alone) this.add(-MORALE.aloneDrain * dt);
    else if (!underFire && this.value < cap) this.value = Math.min(cap, this.value + MORALE.recovery * dt);
  }

  private add(delta: number): void {
    this.value = clamp01(this.value + delta);
  }
}
