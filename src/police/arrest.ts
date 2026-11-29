export const ARREST = {
  /** An officer this close to a player on foot can cuff them (m). */
  footReach: 1.9,
  /** …while the player moves slower than this (m/s), or lies on the ground. */
  footSpeed: 2.2,
  /** Seconds of contact to cuff a player on foot. */
  footTime: 1.3,
  /** An officer this close to the driver's door of a stopped vehicle pulls the player out (m). */
  doorReach: 2.8,
  /** The vehicle counts as stopped below this speed (m/s). */
  vehicleSpeed: 1.2,
  vehicleTime: 2,
  /** Progress lost per second without contact (fraction of the full bar). */
  decay: 1.4,
  /** Seconds on the CUFFED screen before the player is released at the station. */
  holdTime: 4.5,
} as const;

/** What the arrest rules look at for the player this tick. */
export interface ArrestInput {
  /** Distance to the nearest officer able to arrest (m), ∞ if none. */
  officer: number;
  /** That officer is under arrest orders (does not shoot), or the player is down. */
  orders: boolean;
  onFoot: boolean;
  /** Player (on foot) or vehicle speed (m/s). */
  speed: number;
  /** Knocked down / stunned. */
  down: boolean;
  /** Distance from the officer to the driver's door (in a vehicle). */
  door: number;
  /** The vehicle cannot drive (wrecked or no engine). */
  disabled: boolean;
}

export function emptyArrestInput(): ArrestInput {
  return {
    officer: Infinity,
    orders: false,
    onFoot: true,
    speed: 0,
    down: false,
    door: Infinity,
    disabled: false,
  };
}

/**
 * CUFFED rules: the player is arrested when slow or on foot near officers — at low heat (officers
 * under arrest orders) or when stunned at any level. Returns whether contact counts this tick.
 */
export function arrestContact(a: ArrestInput): boolean {
  if (a.onFoot) {
    if (a.officer > ARREST.footReach) return false;
    if (a.down) return true;
    return a.orders && a.speed < ARREST.footSpeed;
  }
  if (a.door > ARREST.doorReach) return false;
  if (a.disabled) return true;
  return a.orders && a.speed < ARREST.vehicleSpeed;
}

/** Arrest progress 0..1 (the HUD bar): fills on contact, drains without it. */
export class ArrestMeter {
  progress = 0;

  /** One tick; returns true when the player is cuffed. */
  step(dt: number, a: ArrestInput): boolean {
    if (arrestContact(a)) {
      this.progress += dt / (a.onFoot ? ARREST.footTime : ARREST.vehicleTime);
      if (this.progress >= 1) {
        this.progress = 0;
        return true;
      }
    } else this.progress = Math.max(0, this.progress - dt * ARREST.decay);
    return false;
  }

  reset(): void {
    this.progress = 0;
  }
}

/** Money and kit lost when caught or flatlined (pure; applied by the composition root). */
export interface Penalty {
  /** Charged (never more than the player has). */
  charge: number;
  loseWeapons: boolean;
  loseArmor: boolean;
}

export function arrestPenalty(level: number, finePerLevel: number, money: number): Penalty {
  return {
    charge: Math.min(Math.max(0, money), finePerLevel * Math.max(1, level)),
    loseWeapons: true,
    loseArmor: false,
  };
}

export function deathPenalty(medicalBill: number, money: number): Penalty {
  return { charge: Math.min(Math.max(0, money), medicalBill), loseWeapons: false, loseArmor: true };
}
