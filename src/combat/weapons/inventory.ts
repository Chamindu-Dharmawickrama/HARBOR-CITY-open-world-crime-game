import type { AmmoType, WeaponDef, WeaponSlot } from './weapon-def';
import { WeaponState } from './weapon-state';

/**
 * Weapons a character carries and their ammo reserves (shared per ammo type). Fists are always
 * owned. Weapons are ordered by slot, then by when they were picked up; number keys select a
 * slot (pressing again cycles inside it), next/previous skip weapons with no ammo left.
 */
export class Inventory {
  private readonly owned: WeaponState[] = [];
  private readonly ammo = new Map<AmmoType, number>();
  current: WeaponState;
  /** Increments whenever the equipped weapon changes (HUD / animation). */
  changes = 0;

  constructor(fists: WeaponDef) {
    this.current = this.add(fists, 0);
  }

  get weapons(): readonly WeaponState[] {
    return this.owned;
  }

  has(id: string): boolean {
    return this.owned.some((w) => w.def.id === id);
  }

  get(id: string): WeaponState | undefined {
    return this.owned.find((w) => w.def.id === id);
  }

  reserve(type: AmmoType | null): number {
    return type === null ? 0 : (this.ammo.get(type) ?? 0);
  }

  /** Rounds in the magazine plus the reserve (what is left to fire). */
  total(w: WeaponState): number {
    if (w.def.kind === 'melee') return Infinity;
    return w.mag + this.reserve(w.def.ammo);
  }

  /** Adds rounds of an ammo type, capped at `cap`. Returns how many were added. */
  addAmmo(type: AmmoType, rounds: number, cap: number): number {
    const have = this.reserve(type);
    const next = Math.max(0, Math.min(cap, have + Math.max(0, Math.round(rounds))));
    this.ammo.set(type, next);
    return next - have;
  }

  /** Removes up to `rounds` from the reserve. Returns how many were taken. */
  take(type: AmmoType | null, rounds: number): number {
    if (type === null || rounds <= 0) return 0;
    const have = this.reserve(type);
    const taken = Math.min(have, rounds);
    this.ammo.set(type, have - taken);
    return taken;
  }

  /**
   * Gives a weapon (if new, its magazine is filled from `rounds`) and `rounds` of its ammo.
   * Returns the weapon's state.
   */
  give(def: WeaponDef, rounds: number): WeaponState {
    let w = this.get(def.id);
    if (!w) {
      const inMag = def.kind === 'melee' ? 0 : Math.min(def.magazine, Math.max(0, rounds));
      w = this.add(def, inMag);
      rounds -= inMag;
    }
    if (def.ammo !== null && rounds > 0) this.addAmmo(def.ammo, rounds, def.maxAmmo);
    return w;
  }

  /** Drops everything but the fists (CUFFED later). */
  clear(): void {
    const fists = this.owned[0];
    this.owned.length = 0;
    this.owned.push(fists);
    this.ammo.clear();
    this.select(fists);
  }

  equip(id: string): boolean {
    const w = this.get(id);
    if (!w) return false;
    this.select(w);
    return true;
  }

  /** Number key: first weapon of the slot, or the next one in it if a slot weapon is already out. */
  selectSlot(slot: WeaponSlot): boolean {
    const inSlot = this.owned.filter((w) => w.def.slot === slot && this.usable(w));
    if (inSlot.length === 0) return false;
    const i = inSlot.indexOf(this.current);
    const next = inSlot[(i + 1) % inSlot.length];
    if (next === this.current) return false;
    this.select(next);
    return true;
  }

  /** Next (+1) / previous (−1) usable weapon. */
  cycle(direction: 1 | -1): boolean {
    const n = this.owned.length;
    const start = this.owned.indexOf(this.current);
    for (let k = 1; k < n; k++) {
      const w = this.owned[(start + direction * k + n * 2) % n];
      if (this.usable(w)) {
        this.select(w);
        return true;
      }
    }
    return false;
  }

  /** Has something to fire (melee always). */
  usable(w: WeaponState): boolean {
    return this.total(w) > 0;
  }

  private select(w: WeaponState): void {
    if (w === this.current) return;
    this.current = w;
    w.equip();
    this.changes++;
  }

  private add(def: WeaponDef, mag: number): WeaponState {
    const w = new WeaponState(def, mag);
    // Keep slot order; within a slot, pickup order.
    let i = this.owned.length;
    while (i > 0 && this.owned[i - 1].def.slot > def.slot) i--;
    this.owned.splice(i, 0, w);
    return w;
  }
}
