import { bloomAfterShot, recoverBloom } from './spread';
import { shotInterval, type MeleeStrike, type WeaponDef } from './weapon-def';

/** Seconds from pressing fire to letting go of a grenade / molotov. */
export const THROW_WINDUP = 0.3;

/** Trigger and reload buttons for one fixed step. */
export interface TriggerInput {
  /** Fire pressed this step / held. */
  pressed: boolean;
  held: boolean;
  /** Reload pressed this step. */
  reload: boolean;
}

/** What happened to a weapon during one step. */
export interface WeaponTickResult {
  /** Rounds that left the barrel this step (each one fires `pellets` pellets). */
  shots: number;
  /** A melee strike whose hit lands this step. */
  strike: MeleeStrike | null;
  /** A melee strike (or the next combo step) started this step — play its clip. */
  strikeStarted: MeleeStrike | null;
  /** A throw started (wind-up animation) / the projectile leaves the hand this step. */
  throwStarted: boolean;
  thrown: boolean;
  reloadStarted: boolean;
  /** Rounds moved from the reserve into the magazine this step (the caller takes them). */
  loaded: number;
  /** Trigger pulled with nothing to fire. */
  dry: boolean;
}

export function emptyTickResult(): WeaponTickResult {
  return {
    shots: 0,
    strike: null,
    strikeStarted: null,
    throwStarted: false,
    thrown: false,
    reloadStarted: false,
    loaded: 0,
    dry: false,
  };
}

function clearResult(r: WeaponTickResult): void {
  r.shots = 0;
  r.strike = null;
  r.strikeStarted = null;
  r.throwStarted = false;
  r.thrown = false;
  r.reloadStarted = false;
  r.loaded = 0;
  r.dry = false;
}

/**
 * Runtime state of one owned weapon: magazine, rate limiting per fire mode (semi, auto, burst,
 * pump, bolt), reloads, bloom, melee combos (strike timing, combo window, queued presses) and
 * throws. Pure and allocation-free; ammo reserves are owned by the inventory and passed in.
 */
export class WeaponState {
  /** Rounds in the magazine (thrown: 1 when one is in hand). */
  mag: number;
  /** Seconds until the next shot may fire (may go negative between shots to keep the rate exact). */
  cooldown = 0;
  /** Seconds left of a reload / of drawing the weapon. */
  reloading = 0;
  equipping = 0;
  /** Rounds left in the current burst. */
  burstLeft = 0;
  /** Spread bloom (deg). */
  bloom = 0;
  shotsFired = 0;
  /** Melee: index of the current / last strike (−1 = none), time into it, hit delivered. */
  comboIndex = -1;
  striking = false;
  strikeTime = 0;
  private delivered = false;
  private queued = false;
  /** Seconds since the last strike ended (combo window). */
  private sinceStrike = 10;
  /** Throw wind-up timer (−1 = not throwing). */
  throwTimer = -1;

  constructor(
    readonly def: WeaponDef,
    mag = def.magazine,
  ) {
    this.mag = Math.min(def.magazine, mag);
  }

  get busy(): boolean {
    return this.reloading > 0 || this.equipping > 0 || this.striking || this.throwTimer >= 0;
  }

  /** The current melee strike (while striking). */
  get strike(): MeleeStrike | null {
    return this.striking ? (this.def.melee[this.comboIndex] ?? null) : null;
  }

  /** Reload progress 0..1 (1 when not reloading). */
  get reloadProgress(): number {
    return this.reloading > 0 && this.def.reload > 0 ? 1 - this.reloading / this.def.reload : 1;
  }

  /** Drawn: starts the equip delay and cancels anything in progress. */
  equip(): void {
    this.equipping = this.def.equipTime;
    this.reloading = 0;
    this.burstLeft = 0;
    this.striking = false;
    this.comboIndex = -1;
    this.throwTimer = -1;
    this.queued = false;
  }

  /** Starts a reload if it makes sense. Returns true when one started. */
  startReload(reserve: number): boolean {
    const def = this.def;
    if (def.kind !== 'firearm' || this.reloading > 0 || this.equipping > 0) return false;
    if (this.mag >= def.magazine || reserve <= 0) return false;
    this.reloading = def.reload;
    this.burstLeft = 0;
    return true;
  }

  /** One fixed step. `reserve` = rounds available for this weapon's ammo type. */
  update(dt: number, input: TriggerInput, reserve: number, out: WeaponTickResult): WeaponTickResult {
    clearResult(out);
    const def = this.def;
    this.cooldown -= dt;
    if (this.cooldown < -1) this.cooldown = -1;
    if (this.equipping > 0) {
      this.equipping = Math.max(0, this.equipping - dt);
      this.bloom = recoverBloom(def.spread, this.bloom, dt);
      return out;
    }
    switch (def.kind) {
      case 'firearm':
        this.updateFirearm(dt, input, reserve, out);
        break;
      case 'melee':
        this.updateMelee(dt, input, out);
        break;
      case 'thrown':
        this.updateThrown(dt, input, reserve, out);
        break;
    }
    if (out.shots === 0) this.bloom = recoverBloom(def.spread, this.bloom, dt);
    return out;
  }

  private updateFirearm(dt: number, input: TriggerInput, reserve: number, out: WeaponTickResult): void {
    const def = this.def;
    if (this.reloading > 0) {
      this.reloading -= dt;
      if (this.reloading <= 0) {
        this.reloading = 0;
        const loaded = Math.min(def.magazine - this.mag, reserve);
        this.mag += loaded;
        out.loaded = loaded;
      }
      return;
    }
    if (input.reload && this.startReload(reserve)) {
      out.reloadStarted = true;
      return;
    }
    if (this.mag <= 0) {
      if (input.pressed || input.held) {
        if (this.startReload(reserve)) out.reloadStarted = true;
        else if (input.pressed) out.dry = true;
      }
      return;
    }
    const interval = shotInterval(def);
    let want: boolean;
    switch (def.fireMode) {
      case 'auto':
        want = input.held;
        break;
      case 'burst':
        if (input.pressed && this.burstLeft === 0 && this.cooldown <= 0) this.burstLeft = def.burst;
        want = this.burstLeft > 0;
        break;
      case 'semi':
      case 'pump':
      case 'bolt':
      case 'melee':
      case 'throw':
        want = input.pressed;
        break;
    }
    // Auto fire keeps its exact cadence across ticks; single shots never "bank" time.
    if (def.fireMode !== 'auto' && def.fireMode !== 'burst' && this.cooldown < 0) this.cooldown = 0;
    while (want && this.cooldown <= 0 && this.mag > 0) {
      this.mag--;
      this.shotsFired++;
      out.shots++;
      this.bloom = bloomAfterShot(def.spread, this.bloom);
      this.cooldown += interval;
      if (def.fireMode === 'burst') {
        this.burstLeft--;
        want = this.burstLeft > 0;
        if (!want) this.cooldown += interval * 2;
      } else if (def.fireMode !== 'auto') want = false;
    }
    if (this.mag === 0) {
      this.burstLeft = 0;
      if (this.startReload(reserve)) out.reloadStarted = true;
    }
  }

  private updateMelee(dt: number, input: TriggerInput, out: WeaponTickResult): void {
    const strikes = this.def.melee;
    if (strikes.length === 0) return;
    if (!this.striking) {
      this.sinceStrike += dt;
      if (!input.pressed || this.cooldown > 0) return;
      const next = this.sinceStrike <= this.def.comboWindow ? this.comboIndex + 1 : 0;
      this.begin(next < strikes.length ? next : 0, out);
      return;
    }
    const strike = strikes[this.comboIndex];
    this.strikeTime += dt;
    if (input.pressed && this.strikeTime > strike.windup * 0.5) this.queued = true;
    if (!this.delivered && this.strikeTime >= strike.windup) {
      this.delivered = true;
      out.strike = strike;
    }
    if (this.strikeTime >= strike.windup + strike.active + strike.recover) {
      this.striking = false;
      this.sinceStrike = 0;
      if (this.queued && this.comboIndex + 1 < strikes.length) this.begin(this.comboIndex + 1, out);
      else if (this.comboIndex + 1 >= strikes.length) {
        // Finished the combo: a short pause before starting over.
        this.comboIndex = -1;
        this.cooldown = 0.15;
      }
      this.queued = false;
    }
  }

  private begin(index: number, out: WeaponTickResult): void {
    this.comboIndex = index;
    this.striking = true;
    this.strikeTime = 0;
    this.delivered = false;
    this.queued = false;
    this.shotsFired++;
    out.strikeStarted = this.def.melee[index] ?? null;
  }

  private updateThrown(dt: number, input: TriggerInput, reserve: number, out: WeaponTickResult): void {
    if (this.throwTimer >= 0) {
      this.throwTimer += dt;
      if (this.throwTimer >= THROW_WINDUP) {
        this.throwTimer = -1;
        this.mag = 0;
        this.shotsFired++;
        out.thrown = true;
        this.cooldown = shotInterval(this.def);
      }
      return;
    }
    if (this.mag <= 0 && reserve > 0 && this.cooldown <= 0) {
      this.mag = 1;
      out.loaded = 1;
    }
    if (!input.pressed) return;
    if (this.mag <= 0) {
      out.dry = this.cooldown <= 0;
      return;
    }
    if (this.cooldown > 0) return;
    this.throwTimer = 0;
    out.throwStarted = true;
  }
}
