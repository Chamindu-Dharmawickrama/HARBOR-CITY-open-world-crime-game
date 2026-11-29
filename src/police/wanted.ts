import type { CrimeDef } from './crime-def';

export const WANTED = {
  maxLevel: 6,
  /** Heat needed for each level (index = level). */
  thresholds: [0, 1, 100, 250, 500, 900, 1500] as readonly number[],
  /** Radius (m) of the area searched around the last known position, per level. */
  searchRadius: [0, 70, 95, 130, 170, 215, 260] as readonly number[],
  /** Seconds unseen outside the search area that take one level off, per level. */
  stepTime: [0, 10, 13, 17, 22, 27, 33] as readonly number[],
  /** After the last sighting the police still know where the player went for this long (s). */
  sightMemory: 0.75,
  /** Hiding (crouched in an alley, sat in a parked car with the engine off) speeds evasion up. */
  hideRate: 1.8,
  /** While hiding the clock also runs inside the search area, slower. */
  hideInsideRate: 0.6,
  /** Getting into another vehicle unseen is worth this share of a step. */
  switchBonus: 0.45,
} as const;

/** Level (0..6) for an amount of heat. */
export function levelForHeat(heat: number): number {
  let level = 0;
  for (let i = 1; i <= WANTED.maxLevel; i++) if (heat >= WANTED.thresholds[i]) level = i;
  return level;
}

/** How the player is lying low this tick (police/hiding rules decide it). */
export interface EvasionInput {
  /** Player position. */
  x: number;
  z: number;
  /** Hiding (counts double outside the area and also runs inside it). */
  hiding: boolean;
}

/**
 * The player's heat: crimes witnessed raise it (level = badges 0..6), sightings tell the police
 * where the player is, and staying unseen outside the search area around the last known position
 * takes it down one level at a time.
 */
export class WantedState {
  heat = 0;
  level = 0;
  /** Seconds since any unit saw the player (∞ = never during this pursuit). */
  sinceSeen = Infinity;
  /** Where the police last saw (or were told about) the player. */
  readonly lastKnown = { x: 0, z: 0 };
  /** Seconds collected toward the next level drop. */
  evade = 0;
  /** The evasion clock ran this tick (outside the area or hiding), and whether hiding counted. */
  evading = false;
  hiding = false;
  /** Level changes not yet read by `takeChange()`. */
  private changed = false;
  private previous = 0;
  private reason = '';

  /** The police can see the player right now (or did a moment ago). */
  get seen(): boolean {
    return this.level > 0 && this.sinceSeen < WANTED.sightMemory;
  }

  get searchRadius(): number {
    return WANTED.searchRadius[this.level] ?? 0;
  }

  get stepTime(): number {
    return WANTED.stepTime[this.level] ?? 0;
  }

  /**
   * A witnessed crime at (x, z): adds its heat (at least up to its minimum level). `seen` = the
   * police saw it themselves (they know where the player is right now).
   */
  commit(crime: CrimeDef, x: number, z: number, seen: boolean): void {
    const before = this.level;
    this.heat = Math.max(this.heat + crime.heat, WANTED.thresholds[crime.minLevel] ?? 0);
    this.heat = Math.min(this.heat, WANTED.thresholds[WANTED.maxLevel] + 500);
    const level = Math.max(this.level, levelForHeat(this.heat));
    if (level !== before) this.setLevel(level, crime.id);
    if (seen || before === 0 || this.sinceSeen > WANTED.sightMemory) {
      // A report tells the police where it happened (they search there).
      this.lastKnown.x = x;
      this.lastKnown.z = z;
    }
    if (seen) this.sinceSeen = 0;
    // New heat interrupts lying low.
    this.evade = 0;
  }

  /** A unit sees the player at (x, z). */
  sighting(x: number, z: number): void {
    if (this.level === 0) return;
    this.sinceSeen = 0;
    this.lastKnown.x = x;
    this.lastKnown.z = z;
    this.evade = 0;
  }

  /** Got into another vehicle while nobody watched: the police lose the description for a while. */
  switchedUnseen(): void {
    if (this.level === 0 || this.seen) return;
    this.evade += this.stepTime * WANTED.switchBonus;
  }

  /** One tick: the evasion clock, level drops. Returns true when the level dropped. */
  step(dt: number, e: EvasionInput): boolean {
    this.evading = false;
    this.hiding = false;
    if (this.level === 0) return false;
    this.sinceSeen += dt;
    if (this.seen) {
      this.evade = 0;
      return false;
    }
    const r = this.searchRadius;
    const outside = (e.x - this.lastKnown.x) ** 2 + (e.z - this.lastKnown.z) ** 2 > r * r;
    const rate = outside ? (e.hiding ? WANTED.hideRate : 1) : e.hiding ? WANTED.hideInsideRate : 0;
    if (rate <= 0) return false;
    this.evading = true;
    this.hiding = e.hiding;
    this.evade += dt * rate;
    if (this.evade < this.stepTime) return false;
    this.evade = 0;
    const level = this.level - 1;
    this.heat = WANTED.thresholds[level] ?? 0;
    this.setLevel(level, 'evaded');
    return true;
  }

  /** Forces a level (debug, scripted events); heat follows. */
  force(level: number, reason = 'debug'): void {
    const l = Math.max(0, Math.min(WANTED.maxLevel, Math.round(level)));
    this.heat = WANTED.thresholds[l] ?? 0;
    this.evade = 0;
    if (l !== this.level) this.setLevel(l, reason);
  }

  /** Back to zero (arrested, flatlined, Fresh Coat). */
  clear(reason: string): void {
    this.heat = 0;
    this.evade = 0;
    this.sinceSeen = Infinity;
    if (this.level !== 0) this.setLevel(0, reason);
  }

  /** The level change since the last call (or null). */
  takeChange(): { level: number; previous: number; reason: string } | null {
    if (!this.changed) return null;
    this.changed = false;
    const out = { level: this.level, previous: this.previous, reason: this.reason };
    this.previous = this.level;
    return out;
  }

  private setLevel(level: number, reason: string): void {
    if (!this.changed) this.previous = this.level;
    this.level = level;
    this.reason = reason;
    this.changed = true;
    if (level === 0) this.sinceSeen = Infinity;
  }
}
